import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { getSupportedAsset } from '../services/stellarService.js';
import { canonicalSha256 } from '../utils/crypto.js';

const router = Router();

const milestoneInputSchema = z.object({
  title: z.string().min(2).max(200),
  acceptanceCriteria: z.string().min(2).max(2000),
  amountUnits: z.string().regex(/^\d+$/, 'amountUnits must be an integer base unit string'),
  dueAt: z.string().datetime(),
});

const createProjectSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().min(5).max(5000),
  clientName: z.string().min(2).max(160),
  clientEmail: z.string().email(),
  assetCode: z.enum(['USDC', 'XLM']).default('USDC'),
  deadlineAt: z.string().datetime(),
  terms: z.object({
    revisionAllowance: z.number().int().min(0).max(20).default(2),
    reviewPeriodHours: z.number().int().min(12).max(720).default(72),
    gracePeriodHours: z.number().int().min(12).max(720).default(48),
    refundRule: z.string().min(5),
    disputeCondition: z.string().min(5),
    handoverRequirement: z.string().min(5),
  }),
  milestones: z.array(milestoneInputSchema).min(1).max(20),
});

async function hydrateProject(projectRow) {
  const [agreementsRes, milestonesRes, escrowRes, deliverablesRes] = await Promise.all([
    query('SELECT * FROM agreements WHERE project_id = $1 ORDER BY version DESC', [projectRow.id]),
    query('SELECT * FROM milestones WHERE project_id = $1 ORDER BY milestone_index ASC', [projectRow.id]),
    query('SELECT * FROM escrows WHERE project_id = $1', [projectRow.id]),
    query('SELECT * FROM deliverables WHERE project_id = $1 ORDER BY submitted_at DESC', [projectRow.id]),
  ]);

  const deliverableByMilestone = new Map();
  for (const d of deliverablesRes.rows) {
    if (!deliverableByMilestone.has(d.milestone_id)) {
      deliverableByMilestone.set(d.milestone_id, d);
    }
  }

  return {
    ...projectRow,
    latestAgreement: agreementsRes.rows[0] || null,
    agreements: agreementsRes.rows,
    escrow: escrowRes.rows[0] || null,
    milestones: milestonesRes.rows.map((m) => ({
      ...m,
      deliverable: deliverableByMilestone.get(m.id) || null,
    })),
  };
}

router.post(
  '/',
  requireAuth,
  requireRole('freelancer', 'admin'),
  validateBody(createProjectSchema),
  async (req, res, next) => {
    try {
      const body = req.validatedBody;
      const assetInfo = getSupportedAsset(body.assetCode);

      const totalUnits = body.milestones.reduce(
        (sum, m) => sum + BigInt(m.amountUnits),
        0n
      );
      if (totalUnits <= 0n) {
        throw new AppError(400, 'Total project amount must be positive');
      }

      const result = await withTransaction(async (client) => {
        // Link existing client user if registered
        const clientUserRes = await client.query(
          'SELECT id FROM users WHERE email = $1',
          [body.clientEmail.trim().toLowerCase()]
        );
        const clientId = clientUserRes.rows[0]?.id || null;

        const projRes = await client.query(
          `INSERT INTO projects (
            title, description, freelancer_id, client_id, client_name, client_email,
            asset_code, asset_address, network, total_amount_units, status, deadline_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING_AGREEMENT', $11)
          RETURNING *`,
          [
            body.title,
            body.description,
            req.user.id,
            clientId,
            body.clientName,
            body.clientEmail.trim().toLowerCase(),
            assetInfo.assetCode,
            assetInfo.assetAddress,
            assetInfo.network,
            totalUnits.toString(),
            body.deadlineAt,
          ]
        );
        const project = projRes.rows[0];

        const agreementPayload = {
          projectId: project.id,
          version: 1,
          assetCode: assetInfo.assetCode,
          assetAddress: assetInfo.assetAddress,
          totalAmountUnits: totalUnits.toString(),
          deadlineAt: body.deadlineAt,
          terms: body.terms,
          milestones: body.milestones,
        };
        const agreementHash = canonicalSha256(agreementPayload);

        const agRes = await client.query(
          `INSERT INTO agreements (
            project_id, version, terms_json, agreement_hash, status, freelancer_accepted_at, created_by
          ) VALUES ($1, 1, $2, $3, 'PROPOSED', NOW(), $4)
          RETURNING *`,
          [project.id, JSON.stringify(body.terms), agreementHash, req.user.id]
        );
        const agreement = agRes.rows[0];

        for (let i = 0; i < body.milestones.length; i++) {
          const m = body.milestones[i];
          await client.query(
            `INSERT INTO milestones (
              project_id, agreement_id, milestone_index, title, acceptance_criteria, amount_units, due_at, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT')`,
            [
              project.id,
              agreement.id,
              i + 1,
              m.title,
              m.acceptanceCriteria,
              m.amountUnits,
              m.dueAt,
            ]
          );
        }

        return project;
      });

      const hydrated = await hydrateProject(result);
      res.status(201).json({ project: hydrated });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;

    const where =
      req.user.role === 'resolver' || req.user.role === 'admin'
        ? 'TRUE'
        : '(p.freelancer_id = $1 OR p.client_id = $1 OR p.client_email = $2)';
    const params =
      req.user.role === 'resolver' || req.user.role === 'admin'
        ? [limit, offset]
        : [req.user.id, req.user.email, limit, offset];

    const sql =
      req.user.role === 'resolver' || req.user.role === 'admin'
        ? `SELECT p.*, u.name AS freelancer_name FROM projects p JOIN users u ON u.id = p.freelancer_id ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`
        : `SELECT p.*, u.name AS freelancer_name FROM projects p JOIN users u ON u.id = p.freelancer_id WHERE ${where} ORDER BY p.created_at DESC LIMIT $3 OFFSET $4`;

    const { rows } = await query(sql, params);
    const hydrated = await Promise.all(rows.map(hydrateProject));
    res.json({ projects: hydrated, page, limit });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT p.*, u.name AS freelancer_name
       FROM projects p
       JOIN users u ON u.id = p.freelancer_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!rows.length) throw new AppError(404, 'Project not found');
    const p = rows[0];

    const isParticipant =
      p.freelancer_id === req.user.id ||
      p.client_id === req.user.id ||
      p.client_email === req.user.email ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isParticipant) throw new AppError(403, 'Access denied to this project');

    const hydrated = await hydrateProject(p);
    res.json({ project: hydrated });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/handover', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query('SELECT * FROM projects WHERE id = $1', [req.params.id]);
    if (!rows.length) throw new AppError(404, 'Project not found');
    const p = rows[0];

    const isFreelancer = p.freelancer_id === req.user.id;
    const isClient = p.client_id === req.user.id || p.client_email === req.user.email;
    if (!isFreelancer && !isClient) {
      throw new AppError(403, 'Only project parties can confirm source handover');
    }

    const col = isFreelancer ? 'handover_freelancer_confirmed' : 'handover_client_confirmed';
    const updated = await query(
      `UPDATE projects SET ${col} = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [p.id]
    );
    res.json({ project: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
