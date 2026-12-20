import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { getSupportedAsset, assertValidStellarPublicKey } from '../services/stellarService.js';
import { canonicalSha256 } from '../utils/crypto.js';
import { processExpiredReviewWindows } from '../services/reviewWindowService.js';
import { createNotification } from '../services/notificationService.js';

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
  clientWalletAddress: z.string().min(56).max(64),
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

export async function hydrateProject(projectRow) {
  const [agreementsRes, milestonesRes, escrowRes, deliverablesRes, filesRes, revisionsRes, extensionsRes] =
    await Promise.all([
      query('SELECT * FROM agreements WHERE project_id = $1 ORDER BY version DESC', [projectRow.id]),
      query('SELECT * FROM milestones WHERE project_id = $1 ORDER BY milestone_index ASC', [projectRow.id]),
      query('SELECT * FROM escrows WHERE project_id = $1', [projectRow.id]),
      query('SELECT * FROM deliverables WHERE project_id = $1 ORDER BY submitted_at DESC', [projectRow.id]),
      query('SELECT * FROM submission_files WHERE project_id = $1 ORDER BY created_at ASC', [projectRow.id]),
      query(
        `SELECT r.*, m.milestone_index, m.title AS milestone_title, u.username AS requested_by_username
         FROM revisions r
         JOIN milestones m ON m.id = r.milestone_id
         LEFT JOIN users u ON u.id = r.requested_by
         WHERE m.project_id = $1
         ORDER BY r.created_at DESC`,
        [projectRow.id]
      ),
      query(
        `SELECT de.*, m.milestone_index, m.title AS milestone_title,
                ru.username AS requested_by_username, ru.wallet_address AS requested_by_wallet
         FROM deadline_extensions de
         JOIN milestones m ON m.id = de.milestone_id
         LEFT JOIN users ru ON ru.id = de.requested_by
         WHERE de.project_id = $1
         ORDER BY de.created_at DESC`,
        [projectRow.id]
      ),
    ]);

  const filesByDeliverable = new Map();
  for (const f of filesRes.rows) {
    if (!f.deliverable_id) continue;
    const list = filesByDeliverable.get(f.deliverable_id) || [];
    list.push({
      id: f.id,
      originalName: f.original_name,
      mimeType: f.mime_type,
      sizeBytes: String(f.size_bytes),
      sha256: f.sha256,
      createdAt: f.created_at,
      downloadUrl: `/api/submissions/files/${f.id}/download`,
    });
    filesByDeliverable.set(f.deliverable_id, list);
  }

  const formatDeliverable = (d) =>
    d
      ? {
          ...d,
          files: filesByDeliverable.get(d.id) || [],
          submissionId: d.id,
        }
      : null;

  const deliverableByMilestone = new Map();
  for (const d of deliverablesRes.rows) {
    if (!deliverableByMilestone.has(d.milestone_id)) {
      deliverableByMilestone.set(d.milestone_id, formatDeliverable(d));
    }
  }
  const allDeliverablesByMilestone = new Map();
  for (const d of deliverablesRes.rows) {
    const list = allDeliverablesByMilestone.get(d.milestone_id) || [];
    list.push(formatDeliverable(d));
    allDeliverablesByMilestone.set(d.milestone_id, list);
  }
  const revisionsByMilestone = new Map();
  for (const r of revisionsRes.rows) {
    const list = revisionsByMilestone.get(r.milestone_id) || [];
    list.push(r);
    revisionsByMilestone.set(r.milestone_id, list);
  }
  const extensionsByMilestone = new Map();
  for (const e of extensionsRes.rows) {
    const list = extensionsByMilestone.get(e.milestone_id) || [];
    list.push(e);
    extensionsByMilestone.set(e.milestone_id, list);
  }

  // Owner-sensitive view of extension signing data is omitted from hydration;
  // the dedicated extension endpoints expose signed XDR only to participants.
  const safeExtensions = extensionsRes.rows.map(({ signed_xdr, ...rest }) => rest);

  return {
    ...projectRow,
    latestAgreement: agreementsRes.rows[0] || null,
    agreements: agreementsRes.rows,
    escrow: escrowRes.rows[0] || null,
    milestones: milestonesRes.rows.map((m) => ({
      ...m,
      deliverable: deliverableByMilestone.get(m.id) || null,
      submissions: allDeliverablesByMilestone.get(m.id) || [],
      revisions: revisionsByMilestone.get(m.id) || [],
      extensions: extensionsByMilestone.get(m.id) || [],
      reviewWindowExpired: Boolean(
        m.status === 'SUBMITTED' &&
          m.review_window_expires_at &&
          new Date(m.review_window_expires_at).getTime() < Date.now()
      ),
    })),
    revisions: revisionsRes.rows,
    deadlineExtensions: safeExtensions,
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
      const clientWallet = body.clientWalletAddress.trim().toUpperCase();
      assertValidStellarPublicKey(clientWallet);
      if (clientWallet === req.user.wallet_address) {
        throw new AppError(400, 'Client wallet must be different from the freelancer wallet');
      }

      const totalUnits = body.milestones.reduce(
        (sum, m) => sum + BigInt(m.amountUnits),
        0n
      );
      if (totalUnits <= 0n) {
        throw new AppError(400, 'Total project amount must be positive');
      }

      const result = await withTransaction(async (client) => {
        // Link existing client user by verified wallet address if registered
        const clientUserRes = await client.query(
          'SELECT id FROM users WHERE wallet_address = $1',
          [clientWallet]
        );
        const clientId = clientUserRes.rows[0]?.id || null;

        const projRes = await client.query(
          `INSERT INTO projects (
            title, description, freelancer_id, client_id, client_name, client_wallet_address,
            asset_code, asset_address, network, total_amount_units, status, deadline_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING_AGREEMENT', $11)
          RETURNING *`,
          [
            body.title,
            body.description,
            req.user.id,
            clientId,
            body.clientName,
            clientWallet,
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
    await processExpiredReviewWindows();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;

    const where =
      req.user.role === 'resolver' || req.user.role === 'admin'
        ? 'TRUE'
        : '(p.freelancer_id = $1 OR p.client_id = $1 OR p.client_wallet_address = $2)';
    const params =
      req.user.role === 'resolver' || req.user.role === 'admin'
        ? [limit, offset]
        : [req.user.id, req.user.wallet_address, limit, offset];

    const sql =
      req.user.role === 'resolver' || req.user.role === 'admin'
        ? `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address FROM projects p JOIN users u ON u.id = p.freelancer_id ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`
        : `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address FROM projects p JOIN users u ON u.id = p.freelancer_id WHERE ${where} ORDER BY p.created_at DESC LIMIT $3 OFFSET $4`;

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
      `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address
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
      p.client_wallet_address === req.user.wallet_address ||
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
    const isClient =
      p.client_id === req.user.id || p.client_wallet_address === req.user.wallet_address;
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

/**
 * POST /api/projects/:id/deletion-request
 * Request mutual project deletion. Either party can initiate; both must agree.
 * Rejected if escrow is funded or active (funds locked on-chain).
 */
router.post(
  '/:id/deletion-request',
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
      if (!rows.length) throw new AppError(404, 'Project not found');
      const project = rows[0];

      const isParty =
        project.freelancer_id === req.user.id ||
        project.client_id === req.user.id ||
        project.client_wallet_address === req.user.wallet_address;
      if (!isParty) throw new AppError(403, 'Only project parties can request deletion');

      // Escrow safety: cannot delete a project with funded/active escrow
      if (project.escrow_id && project.escrow_status !== 'CREATED') {
        throw new AppError(
          409,
          'Cannot delete: escrow is funded or active on-chain. Funds are locked in the Soroban contract.'
        );
      }

      // Check for existing active deletion request
      const existing = await query(
        `SELECT * FROM project_deletion_requests
         WHERE project_id = $1 AND status IN ('REQUESTED', 'AGREED')
         ORDER BY created_at DESC LIMIT 1`,
        [req.params.id]
      );
      if (existing.rows.length) {
        throw new AppError(409, 'A deletion request is already active for this project');
      }

      const updated = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO project_deletion_requests (
            project_id, requested_by, status
          ) VALUES ($1, $2, 'REQUESTED')
          RETURNING *`,
          [req.params.id, req.user.id]
        );

        // Notify the other party
        const otherUserId =
          project.freelancer_id === req.user.id
            ? project.client_id
            : project.freelancer_id;
        if (otherUserId) {
          await createNotification(
            {
              userId: otherUserId,
              projectId: project.id,
              type: 'PROJECT_DELETION_REQUESTED',
              title: 'Project deletion requested',
              body: `${req.user.username || 'A project partner'} has requested to delete "${project.title}". Both parties must agree before the project can be removed.`,
            },
            client
          );
        }

        return ins.rows[0];
      });

      res.status(201).json({ deletionRequest: updated });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/projects/:id/deletion-request/agree
 * Agree to a pending deletion request. Both parties must agree for deletion to proceed.
 */
router.post(
  '/:id/deletion-request/agree',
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
      if (!rows.length) throw new AppError(404, 'Project not found');
      const project = rows[0];

      const isParty =
        project.freelancer_id === req.user.id ||
        project.client_id === req.user.id ||
        project.client_wallet_address === req.user.wallet_address;
      if (!isParty) throw new AppError(403, 'Only project parties can agree to deletion');

      const delRes = await query(
        `SELECT * FROM project_deletion_requests
         WHERE project_id = $1 AND status = 'REQUESTED'
         ORDER BY created_at DESC LIMIT 1`,
        [req.params.id]
      );
      if (!delRes.rows.length) {
        throw new AppError(404, 'No pending deletion request found for this project');
      }
      const deletionRequest = delRes.rows[0];

      if (deletionRequest.requested_by === req.user.id) {
        throw new AppError(400, 'You cannot agree to your own deletion request');
      }

      // Re-verify escrow safety at agreement time
      if (project.escrow_id && project.escrow_status !== 'CREATED') {
        throw new AppError(
          409,
          'Cannot delete: escrow is funded or active on-chain. Funds are locked in the Soroban contract.'
        );
      }

      const isFreelancer = project.freelancer_id === req.user.id;
      const isClient =
        project.client_id === req.user.id ||
        project.client_wallet_address === req.user.wallet_address;

      const updated = await withTransaction(async (client) => {
        const up = await client.query(
          `UPDATE project_deletion_requests
           SET ${isFreelancer ? 'freelancer_agreed_at' : 'client_agreed_at'} = NOW(),
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [deletionRequest.id]
        );

        // Check if both parties have agreed
        const final = await client.query(
          `SELECT * FROM project_deletion_requests WHERE id = $1`,
          [deletionRequest.id]
        );
        const dr = final.rows[0];
        const bothAgreed = Boolean(dr.client_agreed_at && dr.freelancer_agreed_at);

        if (bothAgreed) {
          // Mark as AGREED - project becomes eligible for archival
          await client.query(
            `UPDATE project_deletion_requests
             SET status = 'AGREED', updated_at = NOW()
             WHERE id = $1`,
            [deletionRequest.id]
          );

          // Soft-delete the project: archive status, preserve all records
          await client.query(
            `UPDATE projects
             SET status = 'ARCHIVED', updated_at = NOW()
             WHERE id = $1`,
            [req.params.id]
          );

          // Notify the requester
          await createNotification(
            {
              userId: deletionRequest.requested_by,
              projectId: project.id,
              type: 'PROJECT_DELETION_AGREED',
              title: 'Project deletion agreed',
              body: `${req.user.username || 'A project partner'} agreed to delete "${project.title}". The project has been archived.`,
            },
            client
          );
        } else {
          // Notify the requester that the other party agreed
          await createNotification(
            {
              userId: deletionRequest.requested_by,
              projectId: project.id,
              type: 'PROJECT_DELETION_PARTIAL_AGREE',
              title: 'Deletion agreement received',
              body: `${req.user.username || 'A project partner'} agreed to delete "${project.title}". Waiting for your agreement as well.`,
            },
            client
          );
        }

        return up.rows[0];
      });

      res.json({ deletionRequest: updated, bothAgreed });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/projects/:id/deletion-request/reject
 * Reject a pending deletion request. Cancels the deletion request.
 */
router.post(
  '/:id/deletion-request/reject',
  requireAuth,
  async (req, res, next) => {
    try {
      const { rows } = await query('SELECT * FROM projects WHERE id = $1', [req.params.id]);
      if (!rows.length) throw new AppError(404, 'Project not found');
      const project = rows[0];

      const isParty =
        project.freelancer_id === req.user.id ||
        project.client_id === req.user.id ||
        project.client_wallet_address === req.user.wallet_address;
      if (!isParty) throw new AppError(403, 'Only project parties can reject deletion');

      const delRes = await query(
        `SELECT * FROM project_deletion_requests
         WHERE project_id = $1 AND status = 'REQUESTED'
         ORDER BY created_at DESC LIMIT 1`,
        [req.params.id]
      );
      if (!delRes.rows.length) {
        throw new AppError(404, 'No pending deletion request found for this project');
      }
      const deletionRequest = delRes.rows[0];

      if (deletionRequest.requested_by === req.user.id) {
        throw new AppError(400, 'You cannot reject your own deletion request');
      }

      const { rejectionReason } = req.body || {};

      const updated = await withTransaction(async (client) => {
        await client.query(
          `UPDATE project_deletion_requests
           SET status = 'REJECTED',
               rejected_at = NOW(),
               rejected_by = $1,
               rejection_reason = $2,
               updated_at = NOW()
           WHERE id = $3`,
          [req.user.id, rejectionReason || null, deletionRequest.id]
        );

        // Notify the requester
        await createNotification(
          {
            userId: deletionRequest.requested_by,
            projectId: project.id,
            type: 'PROJECT_DELETION_REJECTED',
            title: 'Project deletion rejected',
            body: `${req.user.username || 'A project partner'} rejected the deletion request for "${project.title}". The project remains active.`,
          },
          client
        );

        return { id: deletionRequest.id, status: 'REJECTED' };
      });

      res.json(updated);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/projects/:id/deletion-request
 * Get the current deletion request status for a project.
 */
router.get(
  '/:id/deletion-request',
  requireAuth,
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `SELECT p.*, u.username AS freelancer_name, u.wallet_address AS freelancer_wallet_address
         FROM projects p
         JOIN users u ON u.id = p.freelancer_id
         WHERE p.id = $1`,
        [req.params.id]
      );
      if (!rows.length) throw new AppError(404, 'Project not found');
      const project = rows[0];

      const isParty =
        project.freelancer_id === req.user.id ||
        project.client_id === req.user.id ||
        project.client_wallet_address === req.user.wallet_address ||
        ['resolver', 'admin'].includes(req.user.role);
      if (!isParty) throw new AppError(403, 'Access denied to this project');

      const delRes = await query(
        `SELECT * FROM project_deletion_requests
         WHERE project_id = $1 AND status IN ('REQUESTED', 'AGREED')
         ORDER BY created_at DESC LIMIT 1`,
        [req.params.id]
      );

      res.json({
        deletionRequest: delRes.rows[0] || null,
        isParty,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
