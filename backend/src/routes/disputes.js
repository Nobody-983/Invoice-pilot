import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { config } from '../config/env.js';
import {
  verifyStellarTransaction,
  verifyContractInvocation,
  prepareContractInvocationXdr,
  getContractEscrowState,
  getContractMilestoneState,
  scVal,
} from '../services/stellarService.js';
import {
  milestoneStatus,
  computeEscrowTotals,
} from '../utils/stellarState.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const isAdminOrResolver = ['resolver', 'admin'].includes(req.user.role);
    const sql = isAdminOrResolver
      ? `SELECT d.*, p.title AS project_title, p.asset_code, m.title AS milestone_title
         FROM disputes d
         JOIN projects p ON p.id = d.project_id
         JOIN milestones m ON m.id = d.milestone_id
         ORDER BY d.created_at DESC`
      : `SELECT d.*, p.title AS project_title, p.asset_code, m.title AS milestone_title
         FROM disputes d
         JOIN projects p ON p.id = d.project_id
         JOIN milestones m ON m.id = d.milestone_id
         WHERE p.freelancer_id = $1 OR p.client_id = $1 OR p.client_wallet_address = $2
         ORDER BY d.created_at DESC`;

    const params = isAdminOrResolver ? [] : [req.user.id, req.user.wallet_address];
    const { rows } = await query(sql, params);
    res.json({ disputes: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT d.*, p.title AS project_title, p.asset_code, p.freelancer_id, p.client_id, p.client_wallet_address, m.title AS milestone_title
       FROM disputes d
       JOIN projects p ON p.id = d.project_id
       JOIN milestones m ON m.id = d.milestone_id
       WHERE d.id = $1`,
      [req.params.id]
    );
    if (!rows.length) throw new AppError(404, 'Dispute not found');
    const d = rows[0];

    const isAllowed =
      d.freelancer_id === req.user.id ||
      d.client_id === req.user.id ||
      d.client_wallet_address === req.user.wallet_address ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isAllowed) throw new AppError(403, 'Access denied');

    res.json({ dispute: d });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/prepare-open',
  requireAuth,
  validateBody(
    z.object({
      projectId: z.string().uuid(),
      milestoneId: z.string().uuid(),
    })
  ),
  async (req, res, next) => {
    try {
      const { projectId, milestoneId } = req.validatedBody;
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.client_id, p.client_wallet_address, e.onchain_escrow_id
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1 AND m.project_id = $2`,
        [milestoneId, projectId]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone or escrow not found');
      const m = mRes.rows[0];
      const isParty =
        m.freelancer_id === req.user.id ||
        m.client_id === req.user.id ||
        m.client_wallet_address === req.user.wallet_address;
      if (!isParty) throw new AppError(403, 'Only project participants can open a dispute');
      if (m.status === 'RELEASED') {
        throw new AppError(409, 'Previously released milestone payments cannot be disputed');
      }
      if (!['SUBMITTED', 'REVISION_REQUESTED'].includes(m.status)) {
        throw new AppError(409, 'Only submitted or under-revision milestones can be disputed on-chain');
      }
      if (!m.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: req.user.wallet_address,
        method: 'open_dispute',
        args: [
          scVal.u64(m.onchain_escrow_id),
          scVal.u32(m.milestone_index - 1),
          scVal.address(req.user.wallet_address),
        ],
      });
      res.json({
        ...prepared,
        onchainEscrowId: m.onchain_escrow_id,
        milestoneIndex: m.milestone_index - 1,
        network: config.stellar.network,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/',
  requireAuth,
  validateBody(
    z.object({
      projectId: z.string().uuid(),
      milestoneId: z.string().uuid(),
      reason: z.string().min(5).max(3000),
      txHash: z.string().length(64).optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const { projectId, milestoneId, reason, txHash } = req.validatedBody;
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.client_id, p.client_wallet_address,
                e.id AS escrow_id, e.onchain_escrow_id, e.contract_id
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1 AND m.project_id = $2`,
        [milestoneId, projectId]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone or escrow not found');
      const m = mRes.rows[0];

      const isParty =
        m.freelancer_id === req.user.id ||
        m.client_id === req.user.id ||
        m.client_wallet_address === req.user.wallet_address;
      if (!isParty) throw new AppError(403, 'Only project participants can open a dispute');

      if (m.status === 'RELEASED') {
        throw new AppError(409, 'Previously released milestone payments cannot be disputed');
      }
      if (m.status === 'DISPUTED') {
        throw new AppError(409, 'Milestone is already disputed');
      }

      let verification = null;
      if (config.stellar.escrowContractId) {
        if (!txHash) {
          throw new AppError(400, 'On-chain open_dispute transaction hash is required');
        }
        if (!m.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
        verification = await verifyContractInvocation(txHash, {
          method: 'open_dispute',
          expectedArgs: [
            BigInt(m.onchain_escrow_id),
            m.milestone_index - 1,
            req.user.wallet_address,
          ],
        });
        const onchainMilestone = await getContractMilestoneState(
          m.onchain_escrow_id,
          m.milestone_index - 1
        );
        if (milestoneStatus(onchainMilestone.state) !== 'Disputed') {
          throw new AppError(
            400,
            `On-chain milestone is not Disputed (state: ${milestoneStatus(onchainMilestone.state) || 'unknown'})`
          );
        }
      }

      const initialMessage = [
        {
          id: `msg_${Date.now()}`,
          author: `${req.user.username || 'User'} (${req.user.role})`,
          role: req.user.role,
          timestamp: new Date().toISOString(),
          body: reason,
        },
      ];

      const dispute = await withTransaction(async (client) => {
        const dRes = await client.query(
          `INSERT INTO disputes (
            project_id, milestone_id, escrow_id, opened_by, reason, disputed_amount_units,
            status, negotiation_deadline_at, messages_json
          ) VALUES ($1, $2, $3, $4, $5, $6, 'NEGOTIATION', NOW() + INTERVAL '48 hours', $7)
          RETURNING *`,
          [
            projectId,
            milestoneId,
            m.escrow_id,
            req.user.id,
            reason,
            m.amount_units,
            JSON.stringify(initialMessage),
          ]
        );

        await client.query(`UPDATE milestones SET status = 'DISPUTED', updated_at = NOW() WHERE id = $1`, [
          milestoneId,
        ]);
        await client.query(`UPDATE escrows SET status = 'DISPUTED', updated_at = NOW() WHERE id = $1`, [
          m.escrow_id,
        ]);
        await client.query(`UPDATE projects SET status = 'DISPUTED', updated_at = NOW() WHERE id = $1`, [
          projectId,
        ]);

        let otherUserId = null;
        if (req.user.id === m.freelancer_id) {
          otherUserId = m.client_id;
          if (!otherUserId && m.client_wallet_address) {
            const cRes = await client.query(
              'SELECT id FROM users WHERE wallet_address = $1',
              [m.client_wallet_address]
            );
            otherUserId = cRes.rows[0]?.id || null;
          }
        } else {
          otherUserId = m.freelancer_id;
        }
        if (otherUserId && otherUserId !== req.user.id) {
          await createNotification(
            {
              userId: otherUserId,
              projectId,
              type: 'DISPUTE_OPENED',
              title: 'Milestone dispute opened',
              body: `A dispute was opened for "${m.title || 'a milestone'}". The disputed escrow funds are frozen until resolver mediation completes.`,
            },
            client
          );
        }

        return dRes.rows[0];
      });

      res.status(201).json({ dispute, verification });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:id/messages',
  requireAuth,
  validateBody(z.object({ body: z.string().min(1).max(3000) })),
  async (req, res, next) => {
    try {
      const dRes = await query(
        `SELECT d.*, p.freelancer_id, p.client_id, p.client_wallet_address
         FROM disputes d
         JOIN projects p ON p.id = d.project_id
         WHERE d.id = $1`,
        [req.params.id]
      );
      if (!dRes.rows.length) throw new AppError(404, 'Dispute not found');
      const d = dRes.rows[0];

      const isAllowed =
        d.freelancer_id === req.user.id ||
        d.client_id === req.user.id ||
        d.client_wallet_address === req.user.wallet_address ||
        ['resolver', 'admin'].includes(req.user.role);
      if (!isAllowed) throw new AppError(403, 'Access denied');

      const messages = Array.isArray(d.messages_json) ? d.messages_json : [];
      messages.push({
        id: `msg_${Date.now()}`,
        author: `${req.user.username || 'User'} (${req.user.role})`,
        role: req.user.role,
        timestamp: new Date().toISOString(),
        body: req.validatedBody.body,
      });

      const updated = await query(
        'UPDATE disputes SET messages_json = $1 WHERE id = $2 RETURNING *',
        [JSON.stringify(messages), d.id]
      );
      res.json({ dispute: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:id/resolve',
  requireAuth,
  requireRole('resolver', 'admin'),
  idempotencyMiddleware,
  validateBody(
    z.object({
      freelancerPct: z.number().int().min(0).max(100),
      txHash: z.string().length(64),
    })
  ),
  async (req, res, next) => {
    try {
      const { freelancerPct, txHash } = req.validatedBody;
      const clientPct = 100 - freelancerPct;

      const dRes = await query(
        `SELECT d.*, p.asset_code, p.asset_address, p.network,
                m.milestone_index, e.onchain_escrow_id, e.contract_id
         FROM disputes d
         JOIN projects p ON p.id = d.project_id
         JOIN milestones m ON m.id = d.milestone_id
         JOIN escrows e ON e.id = d.escrow_id
         WHERE d.id = $1`,
        [req.params.id]
      );
      if (!dRes.rows.length) throw new AppError(404, 'Dispute not found');
      const d = dRes.rows[0];
      if (d.status === 'RESOLVED') throw new AppError(409, 'Dispute is already resolved');

      const resolutionType =
        freelancerPct === 100 ? 'FREELANCER' : freelancerPct === 0 ? 'CLIENT' : 'SPLIT';
      const freelancerAward = (BigInt(d.disputed_amount_units) * BigInt(freelancerPct)) / 100n;
      const clientRefund = BigInt(d.disputed_amount_units) - freelancerAward;

      let verification;
      let onchainTotals = null;
      if (config.stellar.escrowContractId) {
        if (!d.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
        verification = await verifyContractInvocation(txHash, {
          method: 'resolve_dispute',
          expectedArgs: [
            BigInt(d.onchain_escrow_id),
            d.milestone_index - 1,
            freelancerAward,
            clientRefund,
          ],
        });
        const onchain = await getContractEscrowState(d.onchain_escrow_id);
        const state = onchain.state;
        const ms = (state.milestones || [])[d.milestone_index - 1];
        if (!ms) throw new AppError(400, 'On-chain milestone not found after resolution');
        if (milestoneStatus(ms) !== 'Resolved') {
          throw new AppError(
            400,
            `On-chain milestone is not Resolved (state: ${milestoneStatus(ms) || 'unknown'})`
          );
        }
        if (
          BigInt(ms.freelancer_award ?? 0) !== freelancerAward ||
          BigInt(ms.client_award ?? 0) !== clientRefund
        ) {
          throw new AppError(400, 'On-chain dispute awards do not match the requested split');
        }
        onchainTotals = computeEscrowTotals(state);
      } else {
        verification = await verifyStellarTransaction(txHash);
      }

      const resolved = await withTransaction(async (client) => {
        const upD = await client.query(
          `UPDATE disputes
           SET status = 'RESOLVED',
               resolution_type = $1,
               freelancer_pct = $2,
               client_pct = $3,
               resolved_by = $4,
               resolution_tx_hash = $5,
               resolved_at = $6
           WHERE id = $7
           RETURNING *`,
          [resolutionType, freelancerPct, clientPct, req.user.id, txHash, verification.confirmedAt, d.id]
        );

        await client.query(`UPDATE milestones SET status = 'RESOLVED', updated_at = NOW() WHERE id = $1`, [
          d.milestone_id,
        ]);
        if (onchainTotals) {
          await client.query(
            `UPDATE escrows
             SET status = 'RESOLVED',
                 released_amount_units = $1,
                 refunded_amount_units = $2,
                 updated_at = NOW()
             WHERE id = $3`,
            [onchainTotals.releasedAmountUnits, onchainTotals.refundedAmountUnits, d.escrow_id]
          );
        } else {
          await client.query(
            `UPDATE escrows
             SET status = 'RESOLVED',
                 released_amount_units = released_amount_units + $1,
                 refunded_amount_units = refunded_amount_units + $2,
                 updated_at = NOW()
             WHERE id = $3`,
            [freelancerAward.toString(), clientRefund.toString(), d.escrow_id]
          );
        }
        await client.query(`UPDATE projects SET status = 'RESOLVED', updated_at = NOW() WHERE id = $1`, [
          d.project_id,
        ]);

        await client.query(
          `INSERT INTO transactions (
            project_id, escrow_id, milestone_id, tx_hash, tx_type, asset_code, asset_address, amount_units, network, status, confirmed_at, raw_rpc_json
          ) VALUES ($1, $2, $3, $4, 'RESOLVE_DISPUTE', $5, $6, $7, $8, 'CONFIRMED', $9, $10)`,
          [
            d.project_id,
            d.escrow_id,
            d.milestone_id,
            txHash,
            d.asset_code,
            d.asset_address,
            freelancerAward.toString(),
            d.network,
            verification.confirmedAt,
            JSON.stringify(verification.raw),
          ]
        );

        return upD.rows[0];
      });

      res.json({ dispute: resolved, verification });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Prepare the unsigned resolve_dispute Soroban call for the resolver wallet.
 */
router.post(
  '/:id/prepare-resolve',
  requireAuth,
  requireRole('resolver', 'admin'),
  validateBody(z.object({ freelancerPct: z.number().int().min(0).max(100) })),
  async (req, res, next) => {
    try {
      const { freelancerPct } = req.validatedBody;
      const dRes = await query(
        `SELECT d.*, m.milestone_index, e.onchain_escrow_id, e.contract_id
         FROM disputes d
         JOIN milestones m ON m.id = d.milestone_id
         JOIN escrows e ON e.id = d.escrow_id
         WHERE d.id = $1`,
        [req.params.id]
      );
      if (!dRes.rows.length) throw new AppError(404, 'Dispute not found');
      const d = dRes.rows[0];
      if (d.status === 'RESOLVED') throw new AppError(409, 'Dispute is already resolved');
      if (!d.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');

      const freelancerAward =
        (BigInt(d.disputed_amount_units) * BigInt(freelancerPct)) / 100n;
      const clientAward = BigInt(d.disputed_amount_units) - freelancerAward;
      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: req.user.wallet_address,
        method: 'resolve_dispute',
        args: [
          scVal.u64(d.onchain_escrow_id),
          scVal.u32(d.milestone_index - 1),
          scVal.i128(freelancerAward),
          scVal.i128(clientAward),
        ],
      });
      res.json({
        ...prepared,
        onchainEscrowId: d.onchain_escrow_id,
        milestoneIndex: d.milestone_index - 1,
        freelancerAwardUnits: freelancerAward.toString(),
        clientAwardUnits: clientAward.toString(),
        network: config.stellar.network,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
