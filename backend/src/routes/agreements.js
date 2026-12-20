import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { canonicalSha256 } from '../utils/crypto.js';

const router = Router();

const agreementRevisionSchema = z.object({
  terms: z.object({
    revisionAllowance: z.number().int().min(0).max(20),
    reviewPeriodHours: z.number().int().min(12).max(720),
    gracePeriodHours: z.number().int().min(12).max(720),
    refundRule: z.string().min(5),
    disputeCondition: z.string().min(5),
    handoverRequirement: z.string().min(5),
  }),
  revisionNote: z.string().max(1000).optional(),
});

async function assertProjectParticipant(projectId, user) {
  const { rows } = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (!rows.length) throw new AppError(404, 'Project not found');
  const p = rows[0];
  const isFreelancer = p.freelancer_id === user.id;
  const isClient =
    p.client_id === user.id || p.client_wallet_address === user.wallet_address;
  if (!isFreelancer && !isClient) {
    throw new AppError(403, 'Not authorized for this project agreement');
  }
  return { project: p, isFreelancer, isClient };
}

router.post(
  '/projects/:id/agreement',
  requireAuth,
  validateBody(agreementRevisionSchema),
  async (req, res, next) => {
    try {
      const { project } = await assertProjectParticipant(req.params.id, req.user);

      // Cannot modify terms unilaterally if already funded
      const escrowCheck = await query('SELECT status FROM escrows WHERE project_id = $1', [project.id]);
      if (escrowCheck.rows.length && escrowCheck.rows[0].status !== 'CREATED') {
        throw new AppError(409, 'Agreement is locked because escrow is already funded');
      }

      const { terms, revisionNote } = req.validatedBody;
      const latestRes = await query(
        'SELECT MAX(version) AS max_ver FROM agreements WHERE project_id = $1',
        [project.id]
      );
      const nextVersion = Number(latestRes.rows[0]?.max_ver || 0) + 1;

      const milestonesRes = await query(
        'SELECT title, acceptance_criteria, amount_units, due_at FROM milestones WHERE project_id = $1 ORDER BY milestone_index ASC',
        [project.id]
      );

      const agreementHash = canonicalSha256({
        projectId: project.id,
        version: nextVersion,
        assetCode: project.asset_code,
        totalAmountUnits: project.total_amount_units,
        terms,
        milestones: milestonesRes.rows,
      });

      const { rows } = await query(
        `INSERT INTO agreements (
          project_id, version, terms_json, agreement_hash, status, revision_note, created_by
        ) VALUES ($1, $2, $3, $4, 'PROPOSED', $5, $6)
        RETURNING *`,
        [project.id, nextVersion, JSON.stringify(terms), agreementHash, revisionNote || null, req.user.id]
      );

      res.status(201).json({ agreement: rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/agreements/:id',
  requireAuth,
  validateBody(z.object({ revisionNote: z.string().min(3).max(1000) })),
  async (req, res, next) => {
    try {
      const agRes = await query('SELECT * FROM agreements WHERE id = $1', [req.params.id]);
      if (!agRes.rows.length) throw new AppError(404, 'Agreement not found');
      const ag = agRes.rows[0];
      await assertProjectParticipant(ag.project_id, req.user);

      if (ag.status === 'FINALIZED') {
        throw new AppError(409, 'Finalized agreements cannot be edited; propose a new version instead');
      }

      const { rows } = await query(
        `UPDATE agreements
         SET status = 'REVISION_REQUESTED', revision_note = $1
         WHERE id = $2
         RETURNING *`,
        [req.validatedBody.revisionNote, ag.id]
      );
      res.json({ agreement: rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/agreements/:id/accept', requireAuth, async (req, res, next) => {
  try {
    const agRes = await query('SELECT * FROM agreements WHERE id = $1', [req.params.id]);
    if (!agRes.rows.length) throw new AppError(404, 'Agreement not found');
    const ag = agRes.rows[0];

    const { project, isFreelancer, isClient } = await assertProjectParticipant(ag.project_id, req.user);

    const updated = await withTransaction(async (client) => {
      // Link client_id if the client wallet accepted
      if (isClient && !project.client_id) {
        await client.query('UPDATE projects SET client_id = $1 WHERE id = $2', [
          req.user.id,
          project.id,
        ]);
      }

      const col = isFreelancer ? 'freelancer_accepted_at' : 'client_accepted_at';
      const stepRes = await client.query(
        `UPDATE agreements SET ${col} = COALESCE(${col}, NOW()) WHERE id = $1 RETURNING *`,
        [ag.id]
      );
      const curr = stepRes.rows[0];

      if (curr.freelancer_accepted_at && curr.client_accepted_at) {
        const finalRes = await client.query(
          `UPDATE agreements SET status = 'FINALIZED' WHERE id = $1 RETURNING *`,
          [ag.id]
        );
        await client.query(
          `UPDATE projects SET status = 'AGREEMENT_FINALIZED', updated_at = NOW() WHERE id = $1`,
          [project.id]
        );
        return finalRes.rows[0];
      }
      return curr;
    });

    res.json({ agreement: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
