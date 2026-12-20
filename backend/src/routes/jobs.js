import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { getSupportedAsset, assertValidStellarPublicKey } from '../services/stellarService.js';
import { canonicalSha256 } from '../utils/crypto.js';
import { createNotification } from '../services/notificationService.js';
import { hydrateProject } from './projects.js';

const router = Router();

const milestoneInputSchema = z.object({
  title: z.string().min(2).max(200),
  acceptanceCriteria: z.string().min(2).max(2000),
  amountUnits: z.string().regex(/^\d+$/, 'amountUnits must be an integer base unit string'),
  dueAt: z.string().datetime(),
});

const createJobSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().min(5).max(5000),
  freelancerWalletAddress: z.string().min(56).max(64),
  clientName: z.string().min(2).max(160).optional(),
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

/**
 * POST /api/jobs
 * Employer creates a funded-upfront job assigned to a freelancer wallet.
 * Funds are NOT marked secured here; the employer must create + fund the
 * Soroban escrow before the job appears as an available funded job.
 */
router.post(
  '/',
  requireAuth,
  requireRole('client', 'admin'),
  validateBody(createJobSchema),
  async (req, res, next) => {
    try {
      const body = req.validatedBody;
      const assetInfo = getSupportedAsset(body.assetCode);
      const freelancerWallet = body.freelancerWalletAddress.trim().toUpperCase();
      assertValidStellarPublicKey(freelancerWallet);
      if (freelancerWallet === req.user.wallet_address) {
        throw new AppError(400, 'Freelancer wallet must be different from your employer wallet');
      }

      const flRes = await query(
        'SELECT id, wallet_address, username, role FROM users WHERE wallet_address = $1',
        [freelancerWallet]
      );
      if (!flRes.rows.length) {
        throw new AppError(
          400,
          'No InvoicePilot account exists for that freelancer wallet. Ask the freelancer to connect their wallet first.'
        );
      }
      const freelancer = flRes.rows[0];
      if (freelancer.id === req.user.id) {
        throw new AppError(400, 'You cannot create a job for your own wallet');
      }
      if (freelancer.role !== 'freelancer' && freelancer.role !== 'admin') {
        throw new AppError(
          400,
          'The specified wallet is registered as an employer. Ask the freelancer to switch to the Freelancer role.'
        );
      }

      const totalUnits = body.milestones.reduce(
        (sum, m) => sum + BigInt(m.amountUnits),
        0n
      );
      if (totalUnits <= 0n) {
        throw new AppError(400, 'Total job amount must be positive');
      }

      const clientName =
        body.clientName || req.user.company || req.user.username || 'Employer';

      const result = await withTransaction(async (client) => {
        const projRes = await client.query(
          `INSERT INTO projects (
            title, description, freelancer_id, client_id, client_name, client_wallet_address,
            asset_code, asset_address, network, total_amount_units, status, deadline_at, job_origin
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'AWAITING_FUNDING', $11, 'EMPLOYER_REQUEST')
          RETURNING *`,
          [
            body.title,
            body.description,
            freelancer.id,
            req.user.id,
            clientName,
            req.user.wallet_address,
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
            project_id, version, terms_json, agreement_hash, status,
            client_accepted_at, freelancer_accepted_at, created_by
          ) VALUES ($1, 1, $2, $3, 'PROPOSED', NOW(), NULL, $4)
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
            [project.id, agreement.id, i + 1, m.title, m.acceptanceCriteria, m.amountUnits, m.dueAt]
          );
        }

        await createNotification(
          {
            userId: freelancer.id,
            projectId: project.id,
            type: 'JOB_CREATED',
            title: 'New employer job awaiting escrow funding',
            body: `${clientName} created "${body.title}". It becomes available to accept once escrow is funded.`,
          },
          client
        );

        return project;
      });

      const hydrated = await hydrateProject(result);
      res.status(201).json({ project: hydrated, job: hydrated });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/jobs/available
 * Funded employer jobs assigned to the freelancer that they have not accepted yet.
 */
router.get('/available', requireAuth, requireRole('freelancer'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address,
              cu.username AS client_username
       FROM projects p
       JOIN users u ON u.id = p.freelancer_id
       LEFT JOIN users cu ON cu.id = p.client_id
       JOIN escrows e ON e.project_id = p.id
       WHERE p.freelancer_id = $1
         AND p.job_origin = 'EMPLOYER_REQUEST'
         AND p.freelancer_accepted_at IS NULL
         AND e.status = 'FUNDED'
       ORDER BY p.created_at DESC`,
      [req.user.id]
    );
    const hydrated = await Promise.all(rows.map(hydrateProject));
    res.json({ jobs: hydrated });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/jobs/:id
 * Employer job detail for participants.
 */
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address
       FROM projects p JOIN users u ON u.id = p.freelancer_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!rows.length) throw new AppError(404, 'Job not found');
    const p = rows[0];
    const isParty =
      p.freelancer_id === req.user.id ||
      p.client_id === req.user.id ||
      p.client_wallet_address === req.user.wallet_address ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isParty) throw new AppError(403, 'Access denied to this job');
    const hydrated = await hydrateProject(p);
    res.json({ job: hydrated });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/jobs/:id/accept
 * A freelancer accepts a job only after its escrow is actually funded on-chain.
 */
router.post('/:id/accept', requireAuth, requireRole('freelancer'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address,
              e.status AS escrow_status, e.funded_tx_hash, e.id AS escrow_id
       FROM projects p
       JOIN users u ON u.id = p.freelancer_id
       LEFT JOIN escrows e ON e.project_id = p.id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!rows.length) throw new AppError(404, 'Job not found');
    const job = rows[0];

    if (job.freelancer_id !== req.user.id) {
      throw new AppError(403, 'Only the assigned freelancer can accept this job');
    }
    if (job.freelancer_accepted_at) {
      throw new AppError(409, 'Job has already been accepted');
    }
    if (!job.escrow_id) {
      throw new AppError(409, 'Job has no escrow yet and cannot be accepted');
    }
    if (job.escrow_status !== 'FUNDED') {
      throw new AppError(
        409,
        'Job is not currently funded in escrow and cannot be accepted until the employer deposits USDC'
      );
    }

    const updated = await withTransaction(async (client) => {
      const up = await client.query(
        `UPDATE projects
         SET freelancer_accepted_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND freelancer_accepted_at IS NULL
         RETURNING *`,
        [job.id]
      );
      if (!up.rows.length) throw new AppError(409, 'Job has already been accepted');

      await client.query(
        `UPDATE agreements
         SET freelancer_accepted_at = COALESCE(freelancer_accepted_at, NOW()),
             status = 'FINALIZED'
         WHERE project_id = $1
           AND version = (SELECT MAX(version) FROM agreements WHERE project_id = $1)`,
        [job.id]
      );

      if (job.client_id) {
        await createNotification(
          {
            userId: job.client_id,
            projectId: job.id,
            type: 'JOB_ACCEPTED',
            title: 'Freelancer accepted your funded job',
            body: `${req.user.username || 'Freelancer'} accepted "${job.title}". Work can now begin.`,
          },
          client
        );
      }

      return up.rows[0];
    });

    const hydrated = await hydrateProject({
      ...updated,
      freelancer_name: job.freelancer_name,
      freelancer_wallet_address: job.freelancer_wallet_address,
    });
    res.json({ job: hydrated, project: hydrated });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/jobs/:id/cancel
 * Employer cancels a job they own. Only allowed when escrow is not yet funded
 * (status AWAITING_FUNDING / CREATED). Preserves all records for audit.
 */
router.post(
  '/:id/cancel',
  requireAuth,
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `SELECT p.*, e.status AS escrow_status, e.id AS escrow_id
         FROM projects p
         LEFT JOIN escrows e ON e.project_id = p.id
         WHERE p.id = $1`,
        [req.params.id]
      );
      if (!rows.length) throw new AppError(404, 'Job not found');
      const job = rows[0];

      if (job.client_id !== req.user.id && job.client_wallet_address !== req.user.wallet_address) {
        throw new AppError(403, 'Only the employer who created this job can cancel it');
      }

      const alreadyCancelled = job.status === 'CANCELLED';
      if (alreadyCancelled) {
        const hydrated = await hydrateProject(job);
        return res.json({ job: hydrated, cancelled: true, alreadyCancelled: true });
      }

      // Escrow safety: a funded escrow locks funds on-chain. Cancellation is
      // only safe when escrow is CREATED or does not exist yet.
      if (job.escrow_id && job.escrow_status !== 'CREATED') {
        throw new AppError(
          409,
          'Cannot cancel: escrow is already funded or active on-chain. Funds are locked in the Soroban contract and cannot be released without a milestone release, refund, or dispute resolution.'
        );
      }

      const updated = await withTransaction(async (client) => {
        const up = await client.query(
          `UPDATE projects
           SET status = 'CANCELLED', updated_at = NOW()
           WHERE id = $1 AND status != 'CANCELLED'
           RETURNING *`,
          [job.id]
        );
        if (!up.rows.length) throw new AppError(409, 'Job could not be cancelled');

        await createNotification(
          {
            userId: job.freelancer_id,
            projectId: job.id,
            type: 'JOB_CANCELLED',
            title: 'Employer cancelled this job',
            body: `${req.user.username || 'Employer'} cancelled "${job.title}". No funds were deposited on-chain.`,
          },
          client
        );

        return up.rows[0];
      });

      const hydrated = await hydrateProject(updated);
      res.json({ job: hydrated, cancelled: true, alreadyCancelled: false });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
