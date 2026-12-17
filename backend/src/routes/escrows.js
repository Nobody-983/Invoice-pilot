import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { config } from '../config/env.js';
import {
  verifyStellarTransaction,
  prepareContractInvocationXdr,
  scVal,
} from '../services/stellarService.js';

const router = Router();

async function verifyUserOwnsWallet(userId, publicKey) {
  const { rows } = await query(
    'SELECT id FROM wallets WHERE user_id = $1 AND public_key = $2 AND network = $3',
    [userId, publicKey, config.stellar.network]
  );
  if (!rows.length) {
    throw new AppError(
      403,
      'Connected wallet is not registered to your account on Stellar Testnet'
    );
  }
}

router.post('/projects/:id/escrow', requireAuth, async (req, res, next) => {
  try {
    const projRes = await query('SELECT * FROM projects WHERE id = $1', [req.params.id]);
    if (!projRes.rows.length) throw new AppError(404, 'Project not found');
    const project = projRes.rows[0];

    const isParticipant =
      project.freelancer_id === req.user.id ||
      project.client_id === req.user.id ||
      project.client_email === req.user.email;
    if (!isParticipant) throw new AppError(403, 'Not authorized for this project');

    const agRes = await query(
      `SELECT * FROM agreements WHERE project_id = $1 AND status = 'FINALIZED' ORDER BY version DESC LIMIT 1`,
      [project.id]
    );
    if (!agRes.rows.length) {
      throw new AppError(409, 'Agreement must be accepted by both parties before creating escrow');
    }
    const agreement = agRes.rows[0];

    const existing = await query('SELECT * FROM escrows WHERE project_id = $1', [project.id]);
    if (existing.rows.length) {
      return res.json({ escrow: existing.rows[0] });
    }

    const { rows } = await query(
      `INSERT INTO escrows (
        project_id, contract_id, asset_code, asset_address, network, agreement_hash, total_amount_units, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'CREATED')
      RETURNING *`,
      [
        project.id,
        config.stellar.escrowContractId || null,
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
  '/escrows/:id/prepare-fund',
  requireAuth,
  validateBody(z.object({ clientPublicKey: z.string().min(56).max(64), onchainEscrowId: z.number().int().nonnegative() })),
  async (req, res, next) => {
    try {
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_email FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];

      const isClient = escrow.client_id === req.user.id || escrow.client_email === req.user.email;
      if (!isClient) throw new AppError(403, 'Only the project client can fund the escrow');

      await verifyUserOwnsWallet(req.user.id, req.validatedBody.clientPublicKey);

      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: req.validatedBody.clientPublicKey,
        method: 'fund_escrow',
        args: [scVal.u64(req.validatedBody.onchainEscrowId)],
      });

      res.json(prepared);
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
      onchainEscrowId: z.number().int().nonnegative().optional(),
      contractId: z.string().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const { txHash, clientPublicKey, onchainEscrowId, contractId } = req.validatedBody;
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_email FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];

      const isClient = escrow.client_id === req.user.id || escrow.client_email === req.user.email;
      if (!isClient) throw new AppError(403, 'Only the project client can fund this escrow');
      if (escrow.status !== 'CREATED') {
        throw new AppError(409, `Escrow is already in state ${escrow.status}`);
      }

      await verifyUserOwnsWallet(req.user.id, clientPublicKey);

      // Mandatory on-chain verification against Stellar Testnet RPC / Horizon
      const verification = await verifyStellarTransaction(txHash);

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
      `SELECT e.*, p.freelancer_id, p.client_id, p.client_email
       FROM escrows e
       JOIN projects p ON p.id = e.project_id
       WHERE e.id = $1 OR e.project_id = $1`,
      [req.params.id]
    );
    if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
    const escrow = escRes.rows[0];

    const isAllowed =
      escrow.freelancer_id === req.user.id ||
      escrow.client_id === req.user.id ||
      escrow.client_email === req.user.email ||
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

router.post(
  '/escrows/:id/refund',
  requireAuth,
  idempotencyMiddleware,
  validateBody(z.object({ txHash: z.string().length(64), refundAmountUnits: z.string().regex(/^\d+$/) })),
  async (req, res, next) => {
    try {
      const { txHash, refundAmountUnits } = req.validatedBody;
      const escRes = await query(
        `SELECT e.*, p.client_id, p.client_email FROM escrows e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
        [req.params.id]
      );
      if (!escRes.rows.length) throw new AppError(404, 'Escrow not found');
      const escrow = escRes.rows[0];

      const isClient = escrow.client_id === req.user.id || escrow.client_email === req.user.email;
      if (!isClient) throw new AppError(403, 'Only client can claim refund');

      const remaining =
        BigInt(escrow.total_amount_units) -
        BigInt(escrow.released_amount_units) -
        BigInt(escrow.refunded_amount_units);
      if (BigInt(refundAmountUnits) > remaining) {
        throw new AppError(400, 'Refund exceeds remaining escrow balance');
      }

      const verification = await verifyStellarTransaction(txHash);

      const updated = await withTransaction(async (client) => {
        const resUp = await client.query(
          `UPDATE escrows
           SET refunded_amount_units = refunded_amount_units + $1,
               status = 'REFUNDED',
               updated_at = NOW()
           WHERE id = $2
           RETURNING *`,
          [refundAmountUnits, escrow.id]
        );
        await client.query(
          `INSERT INTO transactions (
            project_id, escrow_id, tx_hash, tx_type, asset_code, asset_address, amount_units, network, status, confirmed_at, raw_rpc_json
          ) VALUES ($1, $2, $3, 'CLAIM_REFUND', $4, $5, $6, $7, 'CONFIRMED', $8, $9)`,
          [
            escrow.project_id,
            escrow.id,
            txHash,
            escrow.asset_code,
            escrow.asset_address,
            refundAmountUnits,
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
