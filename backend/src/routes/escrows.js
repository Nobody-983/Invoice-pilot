import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { config } from '../config/env.js';
import {
  verifyStellarTransaction,
  verifyContractInvocation,
  prepareContractInvocationXdr,
  getContractEscrowState,
  scVal,
} from '../services/stellarService.js';
import {
  escrowStatus,
  milestoneStatus,
  computeEscrowTotals,
} from '../utils/stellarState.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();

async function verifyUserOwnsWallet(user, publicKey) {
  const normalized = publicKey.trim().toUpperCase();
  if (normalized !== user.wallet_address) {
    throw new AppError(
      403,
      'Connected wallet does not match your authenticated Stellar identity'
    );
  }
  const { rows } = await query(
    'SELECT id FROM wallets WHERE user_id = $1 AND public_key = $2 AND network = $3 AND verified_at IS NOT NULL',
    [user.id, normalized, config.stellar.network]
  );
  if (!rows.length) {
    throw new AppError(
      403,
      'Connected wallet is not verified for your account on Stellar Testnet'
    );
  }
}

function deriveOnchainEscrowId(projectId) {
  const hex = projectId.replace(/-/g, '').slice(0, 12);
  return BigInt(`0x${hex}`).toString();
}

router.post('/projects/:id/escrow', requireAuth, async (req, res, next) => {
  try {
    const projRes = await query('SELECT * FROM projects WHERE id = $1', [req.params.id]);
    if (!projRes.rows.length) throw new AppError(404, 'Project not found');
    const project = projRes.rows[0];

    const isParticipant =
      project.freelancer_id === req.user.id ||
      project.client_id === req.user.id ||
      project.client_wallet_address === req.user.wallet_address;
    if (!isParticipant) throw new AppError(403, 'Not authorized for this project');

    const agRes = await query(
      `SELECT * FROM agreements WHERE project_id = $1 AND status = 'FINALIZED' ORDER BY version DESC LIMIT 1`,
      [project.id]
    );
    const employerInviteAg = !agRes.rows.length && project.job_origin === 'EMPLOYER_REQUEST'
      ? await query(
          `SELECT * FROM agreements
           WHERE project_id = $1 AND client_accepted_at IS NOT NULL
           ORDER BY version DESC LIMIT 1`,
          [project.id]
        )
      : { rows: [] };
    const agreement = agRes.rows[0] || employerInviteAg.rows[0] || null;
    if (!agreement) {
      throw new AppError(
        409,
        project.job_origin === 'EMPLOYER_REQUEST'
          ? 'Employer job must have employer-accepted terms before creating escrow'
          : 'Agreement must be accepted by both parties before creating escrow'
      );
    }

    const existing = await query('SELECT * FROM escrows WHERE project_id = $1', [project.id]);
    if (existing.rows.length) {
      return res.json({ escrow: existing.rows[0] });
    }

    const { rows } = await query(
      `INSERT INTO escrows (
        project_id, contract_id, onchain_escrow_id, asset_code, asset_address, network, agreement_hash, total_amount_units, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CREATED')
      RETURNING *`,
      [
        project.id,
        config.stellar.escrowContractId || null,
        deriveOnchainEscrowId(project.id),
        project.asset_code,
        project.asset_address,
        project.network,
        agreement.agreement_hash,
        project.total_amount_units,
      ]
    );

    res.status(201).json({ escrow: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/escrows/:id/prepare-create',
  requireAuth,
  validateBody(z.object({ clientPublicKey: z.string().min(56).max(64).optional() })),
  async (req, res, next) => {
    try {
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_wallet_address, p.freelancer_id, p.title
         FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];
      const isClient =
        escrow.client_id === req.user.id ||
        escrow.client_wallet_address === req.user.wallet_address;
      if (!isClient) throw new AppError(403, 'Only the project client can create the on-chain escrow');
      if (escrow.status !== 'CREATED') throw new AppError(409, `Escrow is already in state ${escrow.status}`);

      const clientPublicKey = (req.validatedBody.clientPublicKey || req.user.wallet_address)
        .trim()
        .toUpperCase();
      await verifyUserOwnsWallet(req.user, clientPublicKey);

      const [agRes, msRes, flRes, projRes] = await Promise.all([
        query(
          `SELECT terms_json FROM agreements WHERE project_id = $1 AND status = 'FINALIZED' ORDER BY version DESC LIMIT 1`,
          [escrow.project_id]
        ),
        query(
          'SELECT amount_units, due_at FROM milestones WHERE project_id = $1 ORDER BY milestone_index ASC',
          [escrow.project_id]
        ),
        query('SELECT wallet_address FROM users WHERE id = $1', [escrow.freelancer_id]),
        query('SELECT job_origin, client_name FROM projects WHERE id = $1', [escrow.project_id]),
      ]);
      const jobOrigin = projRes.rows[0]?.job_origin;
      let agreementTerms = agRes.rows[0]?.terms_json || null;
      let agreementHash = escrow.agreement_hash;
      if (!agreementTerms && jobOrigin === 'EMPLOYER_REQUEST') {
        const invAg = await query(
          `SELECT terms_json, agreement_hash FROM agreements
           WHERE project_id = $1 AND client_accepted_at IS NOT NULL
           ORDER BY version DESC LIMIT 1`,
          [escrow.project_id]
        );
        agreementTerms = invAg.rows[0]?.terms_json || null;
        agreementHash = invAg.rows[0]?.agreement_hash || agreementHash;
        if (agreementHash !== escrow.agreement_hash) {
          await query('UPDATE escrows SET agreement_hash = $1 WHERE id = $2', [
            agreementHash,
            escrow.id,
          ]);
          escrow.agreement_hash = agreementHash;
        }
      }
      if (!agreementTerms) throw new AppError(409, 'Finalized agreement required');
      const terms = agreementTerms;

      if (!msRes.rows.length) throw new AppError(409, 'Project has no milestones');
      if (!config.stellar.resolverPublicKey) {
        throw new AppError(503, 'STELLAR_RESOLVER_PUBLIC_KEY is not configured');
      }
      const freelancerWallet = flRes.rows[0]?.wallet_address;
      if (!freelancerWallet) throw new AppError(409, 'Project freelancer wallet missing');

      // Idempotent retry: if create_escrow already succeeded on-chain for this
      // escrow id, skip signing a duplicate create transaction.
      let existingOnchain = null;
      try {
        existingOnchain = await getContractEscrowState(escrow.onchain_escrow_id);
      } catch {
        // Simulation error (NotFound) means the escrow has not been created yet.
        existingOnchain = null;
      }
      if (existingOnchain?.state) {
        if (
          String(existingOnchain.state.client).toUpperCase() !== clientPublicKey ||
          String(existingOnchain.state.freelancer).toUpperCase() !== freelancerWallet.toUpperCase()
        ) {
          throw new AppError(409, 'On-chain escrow id already exists for different parties');
        }
        return res.json({
          alreadyCreated: true,
          contractId: config.stellar.escrowContractId,
          onchainEscrowId: escrow.onchain_escrow_id,
          network: config.stellar.network,
        });
      }

      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: clientPublicKey,
        method: 'create_escrow',
        args: [
          scVal.u64(escrow.onchain_escrow_id),
          scVal.address(clientPublicKey),
          scVal.address(freelancerWallet),
          scVal.address(config.stellar.resolverPublicKey),
          scVal.address(escrow.asset_address),
          scVal.i128(escrow.total_amount_units),
          scVal.bytes32Hex(escrow.agreement_hash),
          scVal.vecI128(msRes.rows.map((m) => m.amount_units)),
          scVal.vecU64(msRes.rows.map((m) => Math.floor(new Date(m.due_at).getTime() / 1000))),
          scVal.u32(terms.revisionAllowance ?? 2),
          scVal.u64(BigInt(terms.reviewPeriodHours ?? 72) * 3600n),
          scVal.u64(BigInt(terms.gracePeriodHours ?? 48) * 3600n),
        ],
      });
      res.json({ ...prepared, onchainEscrowId: escrow.onchain_escrow_id });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/escrows/:id/prepare-fund',
  requireAuth,
  validateBody(z.object({ clientPublicKey: z.string().min(56).max(64).optional() })),
  async (req, res, next) => {
    try {
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_wallet_address FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];

      const isClient =
        escrow.client_id === req.user.id ||
        escrow.client_wallet_address === req.user.wallet_address;
      if (!isClient) throw new AppError(403, 'Only the project client can fund the escrow');
      if (escrow.status !== 'CREATED') {
        throw new AppError(409, `Escrow is already in state ${escrow.status}`);
      }
      if (!escrow.onchain_escrow_id) {
        throw new AppError(409, 'Escrow has no on-chain id assigned');
      }

      const clientPublicKey = (req.validatedBody.clientPublicKey || req.user.wallet_address)
        .trim()
        .toUpperCase();
      await verifyUserOwnsWallet(req.user, clientPublicKey);

      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: clientPublicKey,
        method: 'fund_escrow',
        args: [scVal.u64(escrow.onchain_escrow_id)],
      });

      res.json({ ...prepared, onchainEscrowId: escrow.onchain_escrow_id });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/escrows/:id/fund',
  requireAuth,
  idempotencyMiddleware,
  validateBody(
    z.object({
      txHash: z.string().length(64),
      clientPublicKey: z.string().min(56).max(64),
      onchainEscrowId: z
        .union([
          z.number().int().nonnegative(),
          z.string().regex(/^\d+$/).transform((v) => Number(v)),
        ])
        .optional(),
      contractId: z.string().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const { txHash, clientPublicKey, onchainEscrowId, contractId } = req.validatedBody;
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_wallet_address, p.freelancer_id, p.job_origin, p.title,
                fu.wallet_address AS freelancer_wallet
         FROM escrows e
         JOIN projects p ON p.id = e.project_id
         JOIN users fu ON fu.id = p.freelancer_id
         WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];

      const isClient =
        escrow.client_id === req.user.id ||
        escrow.client_wallet_address === req.user.wallet_address;
      if (!isClient) throw new AppError(403, 'Only the project client can fund this escrow');
      if (escrow.status !== 'CREATED') {
        throw new AppError(409, `Escrow is already in state ${escrow.status}`);
      }
      if (contractId && contractId !== config.stellar.escrowContractId) {
        throw new AppError(400, 'contractId does not match the configured escrow contract');
      }
      if (
        onchainEscrowId !== undefined &&
        String(onchainEscrowId) !== String(escrow.onchain_escrow_id)
      ) {
        throw new AppError(400, 'onchainEscrowId does not match this escrow');
      }

      await verifyUserOwnsWallet(req.user, clientPublicKey);

      // Mandatory on-chain verification: confirmed successful fund_escrow call
      // on the configured contract with this escrow id.
      const verification = await verifyContractInvocation(txHash, {
        method: 'fund_escrow',
        expectedArgs: [BigInt(escrow.onchain_escrow_id)],
      });

      // Authoritative contract state must show the escrow funded with the
      // expected parties, token and total.
      let onchainState;
      try {
        const onchain = await getContractEscrowState(escrow.onchain_escrow_id);
        onchainState = onchain.state;
      } catch (err) {
        throw new AppError(400, `Unable to read escrow contract state after funding: ${err.message}`);
      }
      if (escrowStatus(onchainState) !== 'Funded') {
        throw new AppError(400, `On-chain escrow is not funded (state: ${escrowStatus(onchainState) || 'unknown'})`);
      }
      if (BigInt(onchainState.total) !== BigInt(escrow.total_amount_units)) {
        throw new AppError(400, 'On-chain escrow total does not match the project amount');
      }
      if (String(onchainState.client).toUpperCase() !== clientPublicKey) {
        throw new AppError(400, 'On-chain escrow client does not match the authenticated client wallet');
      }
      if (String(onchainState.freelancer).toUpperCase() !== String(escrow.freelancer_wallet).toUpperCase()) {
        throw new AppError(400, 'On-chain escrow freelancer does not match the project freelancer wallet');
      }
      if (String(onchainState.token).toUpperCase() !== String(escrow.asset_address).toUpperCase()) {
        throw new AppError(400, 'On-chain escrow token does not match the project asset');
      }
      if (
        config.stellar.resolverPublicKey &&
        String(onchainState.resolver).toUpperCase() !== config.stellar.resolverPublicKey.toUpperCase()
      ) {
        throw new AppError(400, 'On-chain escrow resolver does not match STELLAR_RESOLVER_PUBLIC_KEY');
      }

      const updated = await withTransaction(async (client) => {
        const upRes = await client.query(
          `UPDATE escrows
           SET status = 'FUNDED',
               funded_tx_hash = $1,
               funded_at = $2,
               onchain_escrow_id = COALESCE($3, onchain_escrow_id),
               contract_id = COALESCE($4, contract_id),
               updated_at = NOW()
           WHERE id = $5
           RETURNING *`,
          [txHash, verification.confirmedAt, onchainEscrowId ?? null, contractId || null, escrow.id]
        );

        await client.query(
          `UPDATE projects SET status = 'FUNDED', updated_at = NOW() WHERE id = $1`,
          [escrow.project_id]
        );

        // Unlock first milestone to IN_PROGRESS and remaining to LOCKED
        await client.query(
          `UPDATE milestones
           SET status = CASE WHEN milestone_index = 1 THEN 'IN_PROGRESS' ELSE 'LOCKED' END,
               updated_at = NOW()
           WHERE project_id = $1`,
          [escrow.project_id]
        );

        await client.query(
          `INSERT INTO transactions (
            project_id, escrow_id, tx_hash, tx_type, asset_code, asset_address, amount_units, network, status, confirmed_at, raw_rpc_json
          ) VALUES ($1, $2, $3, 'FUND_ESCROW', $4, $5, $6, $7, 'CONFIRMED', $8, $9)`,
          [
            escrow.project_id,
            escrow.id,
            txHash,
            escrow.asset_code,
            escrow.asset_address,
            escrow.total_amount_units,
            escrow.network,
            verification.confirmedAt,
            JSON.stringify(verification.raw),
          ]
        );

        await createNotification(
          {
            userId: escrow.freelancer_id,
            projectId: escrow.project_id,
            type: 'ESCROW_FUNDED',
            title:
              escrow.job_origin === 'EMPLOYER_REQUEST'
                ? 'Funded job available to accept'
                : 'Escrow funded on-chain',
            body:
              escrow.job_origin === 'EMPLOYER_REQUEST'
                ? `${escrow.title} is now funded in escrow. Accept the funded job to begin work.`
                : `${escrow.title} escrow is funded on-chain; work can begin.`,
          },
          client
        );

        return upRes.rows[0];
      });

      res.json({ escrow: updated, verification });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/escrows/:id', requireAuth, async (req, res, next) => {
  try {
    const escRes = await query(
      `SELECT e.*, p.freelancer_id, p.client_id, p.client_wallet_address
       FROM escrows e
       JOIN projects p ON p.id = e.project_id
       WHERE e.id::text = $1 OR e.project_id::text = $1`,
      [req.params.id]
    );
    if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
    const escrow = escRes.rows[0];

    const isAllowed =
      escrow.freelancer_id === req.user.id ||
      escrow.client_id === req.user.id ||
      escrow.client_wallet_address === req.user.wallet_address ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isAllowed) throw new AppError(403, 'Access denied');

    const txRes = await query(
      'SELECT * FROM transactions WHERE escrow_id = $1 ORDER BY created_at DESC',
      [escrow.id]
    );

    res.json({ escrow, transactions: txRes.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/escrows/:id/balance', requireAuth, async (req, res, next) => {
  try {
    const escRes = await query(
      `SELECT e.*, p.freelancer_id, p.client_id, p.client_wallet_address
       FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
      [req.params.id]
    );
    if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
    const escrow = escRes.rows[0];
    const isAllowed =
      escrow.freelancer_id === req.user.id ||
      escrow.client_id === req.user.id ||
      escrow.client_wallet_address === req.user.wallet_address ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isAllowed) throw new AppError(403, 'Access denied');

    const dbRemaining = (
      BigInt(escrow.total_amount_units) -
      BigInt(escrow.released_amount_units) -
      BigInt(escrow.refunded_amount_units)
    ).toString();

    let onchain = { available: false, reason: 'On-chain escrow not configured or not yet created' };
    if (config.stellar.escrowContractId && escrow.onchain_escrow_id) {
      try {
        const state = await getContractEscrowState(escrow.onchain_escrow_id);
        onchain = { available: true, ...state };
      } catch (err) {
        onchain = { available: false, reason: err.message };
      }
    }
    res.json({
      escrowId: escrow.id,
      contractId: config.stellar.escrowContractId || null,
      onchainEscrowId: escrow.onchain_escrow_id,
      dbBalance: {
        totalAmountUnits: escrow.total_amount_units,
        releasedAmountUnits: escrow.released_amount_units,
        refundedAmountUnits: escrow.refunded_amount_units,
        remainingUnits: dbRemaining,
        status: escrow.status,
      },
      onchain,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/escrows/:id/refund',
  requireAuth,
  idempotencyMiddleware,
  validateBody(
    z.object({
      txHash: z.string().length(64),
      refundAmountUnits: z.string().regex(/^\d+$/).optional(),
      milestoneId: z.string().uuid().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const { txHash, refundAmountUnits, milestoneId } = req.validatedBody;
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_wallet_address FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];

      const isClient =
        escrow.client_id === req.user.id ||
        escrow.client_wallet_address === req.user.wallet_address;
      if (!isClient) throw new AppError(403, 'Only client can claim refund');

      let verification;
      let verifiedRefundUnits;
      let verifiedTotals = null;
      let onchainMilestone = null;

      if (config.stellar.escrowContractId) {
        if (!milestoneId) {
          throw new AppError(400, 'milestoneId is required for on-chain refund verification');
        }
        const mRes = await query(
          `SELECT m.* FROM milestones m WHERE m.id = $1 AND m.project_id = $2`,
          [milestoneId, escrow.project_id]
        );
        if (!mRes.rows.length) throw new AppError(404, 'Milestone not found for this escrow');
        const milestone = mRes.rows[0];
        if (!escrow.onchain_escrow_id) {
          throw new AppError(409, 'Escrow has no on-chain id');
        }

        verification = await verifyContractInvocation(txHash, {
          method: 'claim_refund',
          expectedArgs: [BigInt(escrow.onchain_escrow_id), milestone.milestone_index - 1],
        });

        const onchain = await getContractEscrowState(escrow.onchain_escrow_id);
        const state = onchain.state;
        const ms = (state.milestones || [])[milestone.milestone_index - 1];
        if (!ms) throw new AppError(400, 'On-chain milestone not found after refund');
        if (String(ms.client_award ?? '0') !== String(milestone.amount_units)) {
          throw new AppError(400, 'On-chain milestone refund award does not match the milestone amount');
        }
        if (milestoneStatus(ms) !== 'Refunded') {
          throw new AppError(
            400,
            `On-chain milestone is not Refunded (state: ${milestoneStatus(ms) || 'unknown'})`
          );
        }
        verifiedTotals = computeEscrowTotals(state);
        verifiedRefundUnits = String(milestone.amount_units);
        onchainMilestone = milestone;
      } else {
        if (!refundAmountUnits) {
          throw new AppError(400, 'refundAmountUnits is required');
        }
        const remaining =
          BigInt(escrow.total_amount_units) -
          BigInt(escrow.released_amount_units) -
          BigInt(escrow.refunded_amount_units);
        if (BigInt(refundAmountUnits) > remaining) {
          throw new AppError(400, 'Refund exceeds remaining escrow balance');
        }
        verification = await verifyStellarTransaction(txHash);
        verifiedRefundUnits = refundAmountUnits;
      }

      if (
        refundAmountUnits &&
        BigInt(refundAmountUnits) !== BigInt(verifiedRefundUnits)
      ) {
        throw new AppError(400, 'refundAmountUnits does not match the verified on-chain refund');
      }

      const updated = await withTransaction(async (client) => {
        const resUp = await client.query(
          `UPDATE escrows
           SET refunded_amount_units = $1,
               released_amount_units = COALESCE($3, released_amount_units),
               status = 'REFUNDED',
               updated_at = NOW()
           WHERE id = $2
           RETURNING *`,
          [
            verifiedTotals ? verifiedTotals.refundedAmountUnits : verifiedRefundUnits,
            escrow.id,
            verifiedTotals ? verifiedTotals.releasedAmountUnits : null,
          ]
        );
        if (onchainMilestone) {
          await client.query(
            `UPDATE milestones SET status = 'REFUNDED', updated_at = NOW() WHERE id = $1`,
            [onchainMilestone.id]
          );
        }
        await client.query(
          `INSERT INTO transactions (
            project_id, escrow_id, milestone_id, tx_hash, tx_type, asset_code, asset_address, amount_units, network, status, confirmed_at, raw_rpc_json
          ) VALUES ($1, $2, $3, $4, 'CLAIM_REFUND', $5, $6, $7, $8, 'CONFIRMED', $9, $10)`,
          [
            escrow.project_id,
            escrow.id,
            onchainMilestone?.id || null,
            txHash,
            escrow.asset_code,
            escrow.asset_address,
            verifiedRefundUnits,
            escrow.network,
            verification.confirmedAt,
            JSON.stringify(verification.raw),
          ]
        );
        return resUp.rows[0];
      });

      res.json({ escrow: updated, verification });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
