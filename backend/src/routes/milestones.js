import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { canonicalSha256 } from '../utils/crypto.js';
import { verifyStellarTransaction } from '../services/stellarService.js';

const router = Router();

const submitSchema = z.object({
  summary: z.string().min(5).max(5000),
  previewUrl: z.string().url().optional(),
  evidenceUrls: z.array(z.string().url()).max(10).default([]),
  handoverNotes: z.string().max(2000).optional(),
});

router.post(
  '/milestones/:id/submit',
  requireAuth,
  validateBody(submitSchema),
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.title AS project_title, p.client_id, p.client_name, p.asset_code
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
      const milestone = mRes.rows[0];

      if (milestone.freelancer_id !== req.user.id) {
        throw new AppError(403, 'Only the assigned freelancer can submit work');
      }
      if (!['IN_PROGRESS', 'REVISION_REQUESTED'].includes(milestone.status)) {
        throw new AppError(409, `Cannot submit milestone in status ${milestone.status}`);
      }

      const escRes = await query('SELECT status FROM escrows WHERE project_id = $1', [
        milestone.project_id,
      ]);
      if (!escRes.rows.length || !['FUNDED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(escRes.rows[0].status)) {
        throw new AppError(409, 'Escrow must be funded before submitting deliverables');
      }

      const { summary, previewUrl, evidenceUrls, handoverNotes } = req.validatedBody;
      const evidenceHash = canonicalSha256({
        milestoneId: milestone.id,
        summary,
        previewUrl: previewUrl || null,
        evidenceUrls,
      });

      const deliverable = await withTransaction(async (client) => {
        const dRes = await client.query(
          `INSERT INTO deliverables (
            milestone_id, project_id, submitted_by, summary, preview_url, evidence_urls, evidence_hash, handover_notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING *`,
          [
            milestone.id,
            milestone.project_id,
            req.user.id,
            summary,
            previewUrl || null,
            JSON.stringify(evidenceUrls),
            evidenceHash,
            handoverNotes || null,
          ]
        );

        await client.query(
          `UPDATE milestones SET status = 'SUBMITTED', submitted_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [milestone.id]
        );
        await client.query(
          `UPDATE projects SET status = 'IN_PROGRESS', updated_at = NOW() WHERE id = $1`,
          [milestone.project_id]
        );
        await client.query(
          `UPDATE escrows SET status = 'IN_PROGRESS', updated_at = NOW() WHERE project_id = $1`,
          [milestone.project_id]
        );

        return dRes.rows[0];
      });

      res.status(201).json({ deliverable, status: 'SUBMITTED' });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/milestones/:id/revision',
  requireAuth,
  validateBody(z.object({ reason: z.string().min(3).max(2000) })),
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.client_id, p.client_email, a.terms_json
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         LEFT JOIN agreements a ON a.id = m.agreement_id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
      const milestone = mRes.rows[0];

      const isClient =
        milestone.client_id === req.user.id || milestone.client_email === req.user.email;
      if (!isClient) {
        throw new AppError(403, 'Only the project client can request a revision');
      }
      if (milestone.status !== 'SUBMITTED') {
        throw new AppError(409, 'Revision can only be requested on a submitted milestone');
      }

      const maxRevisions = Number(milestone.terms_json?.revisionAllowance ?? 2);
      if (milestone.revisions_used >= maxRevisions) {
        throw new AppError(
          409,
          `Revision allowance (${maxRevisions}) exhausted. Approve or open a dispute.`
        );
      }

      const updated = await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO revisions (milestone_id, requested_by, reason) VALUES ($1, $2, $3)`,
          [milestone.id, req.user.id, req.validatedBody.reason]
        );
        const up = await client.query(
          `UPDATE milestones
           SET status = 'REVISION_REQUESTED', revisions_used = revisions_used + 1, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [milestone.id]
        );
        return up.rows[0];
      });

      res.json({ milestone: updated });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/milestones/:id/approve',
  requireAuth,
  idempotencyMiddleware,
  validateBody(z.object({ txHash: z.string().length(64) })),
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.client_id, p.client_email, p.client_name, p.title AS project_title, p.asset_code, p.asset_address, p.network, e.id AS escrow_id, e.status AS escrow_status, e.total_amount_units, e.released_amount_units
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone or escrow not found');
      const m = mRes.rows[0];

      const isClient = m.client_id === req.user.id || m.client_email === req.user.email;
      if (!isClient) {
        throw new AppError(403, 'Only the project client can approve and release payment');
      }
      if (m.status === 'RELEASED') {
        throw new AppError(409, 'Milestone has already been released (duplicate release blocked)');
      }
      if (m.status === 'DISPUTED' || m.escrow_status === 'DISPUTED') {
        throw new AppError(409, 'Disputed funds are frozen and cannot be released without resolution');
      }
      if (m.status !== 'SUBMITTED') {
        throw new AppError(409, `Milestone must be SUBMITTED before approval (current: ${m.status})`);
      }

      const remaining = BigInt(m.total_amount_units) - BigInt(m.released_amount_units);
      if (BigInt(m.amount_units) > remaining) {
        throw new AppError(409, 'Release amount exceeds remaining escrow balance');
      }

      // Mandatory Stellar Testnet verification before recording release
      const verification = await verifyStellarTransaction(req.validatedBody.txHash);

      const result = await withTransaction(async (client) => {
        const upM = await client.query(
          `UPDATE milestones
           SET status = 'RELEASED', approved_at = NOW(), released_at = $1, updated_at = NOW()
           WHERE id = $2
           RETURNING *`,
          [verification.confirmedAt, m.id]
        );

        // Unlock next milestone if present
        await client.query(
          `UPDATE milestones
           SET status = 'IN_PROGRESS', updated_at = NOW()
           WHERE project_id = $1 AND milestone_index = $2 AND status = 'LOCKED'`,
          [m.project_id, m.milestone_index + 1]
        );

        const newReleased = BigInt(m.released_amount_units) + BigInt(m.amount_units);
        const allReleased = newReleased >= BigInt(m.total_amount_units);
        const nextEscrowStatus = allReleased ? 'COMPLETED' : 'IN_PROGRESS';

        await client.query(
          `UPDATE escrows
           SET released_amount_units = $1, status = $2, updated_at = NOW()
           WHERE id = $3`,
          [newReleased.toString(), nextEscrowStatus, m.escrow_id]
        );
        await client.query(
          `UPDATE projects SET status = $1, updated_at = NOW() WHERE id = $2`,
          [nextEscrowStatus, m.project_id]
        );

        await client.query(
          `INSERT INTO transactions (
            project_id, escrow_id, milestone_id, tx_hash, tx_type, asset_code, asset_address, amount_units, network, status, confirmed_at, raw_rpc_json
          ) VALUES ($1, $2, $3, $4, 'RELEASE_MILESTONE', $5, $6, $7, $8, 'CONFIRMED', $9, $10)`,
          [
            m.project_id,
            m.escrow_id,
            m.id,
            req.validatedBody.txHash,
            m.asset_code,
            m.asset_address,
            m.amount_units,
            m.network,
            verification.confirmedAt,
            JSON.stringify(verification.raw),
          ]
        );

        const invNum = `IP-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
        await client.query(
          `INSERT INTO invoices (
            invoice_number, project_id, milestone_id, freelancer_id, client_id, client_name,
            project_title, milestone_title, asset_code, amount_units, status, due_at, paid_at, tx_hash
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PAID', NOW(), $11, $12)`,
          [
            invNum,
            m.project_id,
            m.id,
            m.freelancer_id,
            m.client_id,
            m.client_name,
            m.project_title,
            m.title,
            m.asset_code,
            m.amount_units,
            verification.confirmedAt,
            req.validatedBody.txHash,
          ]
        );

        return upM.rows[0];
      });

      res.json({ milestone: result, verification });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
