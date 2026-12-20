import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { canonicalSha256 } from '../utils/crypto.js';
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
  escrowStatus,
  milestoneStatus,
  computeEscrowTotals,
  allMilestonesFinal,
  bytesEqualHex,
} from '../utils/stellarState.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();

const submitSchema = z.object({
  summary: z.string().min(5).max(5000),
  previewUrl: z.string().url().optional(),
  evidenceUrls: z.array(z.string().url()).max(10).default([]),
  repoUrl: z.string().url().max(500).optional(),
  deployUrl: z.string().url().max(500).optional(),
  completionNotes: z.string().max(4000).optional(),
  handoverNotes: z.string().max(2000).optional(),
  fileIds: z.array(z.string().uuid()).max(5).default([]),
  txHash: z.string().length(64).optional(),
});

router.post(
  '/milestones/:id/submit',
  requireAuth,
  validateBody(submitSchema),
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.title AS project_title, p.client_id, p.client_wallet_address, p.client_name, p.asset_code, p.job_origin, p.freelancer_accepted_at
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
      if (milestone.job_origin === 'EMPLOYER_REQUEST' && !milestone.freelancer_accepted_at) {
        throw new AppError(409, 'Accept the funded job before submitting work');
      }
      if (!['IN_PROGRESS', 'REVISION_REQUESTED'].includes(milestone.status)) {
        throw new AppError(409, `Cannot submit milestone in status ${milestone.status}`);
      }

      const escRes = await query(
        'SELECT status, onchain_escrow_id, contract_id FROM escrows WHERE project_id = $1',
        [milestone.project_id]
      );
      if (!escRes.rows.length || !['FUNDED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(escRes.rows[0].status)) {
        throw new AppError(409, 'Escrow must be funded before submitting deliverables');
      }
      const escrow = escRes.rows[0];

      const {
        summary,
        previewUrl,
        evidenceUrls,
        repoUrl,
        deployUrl,
        completionNotes,
        handoverNotes,
        fileIds,
        txHash,
      } = req.validatedBody;

      // Load pending uploads owned by this freelancer for this milestone.
      let files = [];
      if (fileIds.length) {
        const fileRes = await query(
          `SELECT * FROM submission_files
           WHERE id = ANY($1::uuid[]) AND milestone_id = $2
             AND uploaded_by = $3 AND deliverable_id IS NULL`,
          [fileIds, milestone.id, req.user.id]
        );
        const byId = new Map(fileRes.rows.map((f) => [f.id, f]));
        files = fileIds.map((id) => byId.get(id)).filter(Boolean);
        if (files.length !== fileIds.length) {
          throw new AppError(
            400,
            'One or more uploaded files are invalid, already attached, or not owned by you'
          );
        }
      }

      const evidenceHash = canonicalSha256({
        milestoneId: milestone.id,
        summary,
        previewUrl: previewUrl || null,
        evidenceUrls,
        repoUrl: repoUrl || null,
        deployUrl: deployUrl || null,
        files: files.map((f) => ({ name: f.original_name, sha256: f.sha256 })),
      });

      let verification = null;
      if (config.stellar.escrowContractId) {
        if (!txHash) {
          throw new AppError(400, 'On-chain submit_milestone transaction hash is required');
        }
        if (!escrow.onchain_escrow_id) {
          throw new AppError(409, 'Escrow has no on-chain id');
        }
        verification = await verifyContractInvocation(txHash, {
          method: 'submit_milestone',
          expectedArgs: [
            BigInt(escrow.onchain_escrow_id),
            milestone.milestone_index - 1,
            evidenceHash,
          ],
        });
        const onchainMilestone = await getContractMilestoneState(
          escrow.onchain_escrow_id,
          milestone.milestone_index - 1
        );
        if (milestoneStatus(onchainMilestone.state) !== 'Submitted') {
          throw new AppError(
            400,
            `On-chain milestone is not Submitted (state: ${milestoneStatus(onchainMilestone.state) || 'unknown'})`
          );
        }
        if (!bytesEqualHex(onchainMilestone.state.evidence_hash, evidenceHash)) {
          throw new AppError(400, 'On-chain submission evidence hash does not match the deliverable');
        }
      }

      const termsRes = await query(
        `SELECT terms_json FROM agreements
         WHERE project_id = $1 AND status = 'FINALIZED'
         ORDER BY version DESC LIMIT 1`,
        [milestone.project_id]
      );
      const reviewHours = Number(termsRes.rows[0]?.terms_json?.reviewPeriodHours ?? 72);
      const reviewWindowExpiresAt = new Date(
        Date.now() + reviewHours * 3600 * 1000
      ).toISOString();

      const deliverable = await withTransaction(async (client) => {
        const dRes = await client.query(
          `INSERT INTO deliverables (
            milestone_id, project_id, submitted_by, summary, preview_url, evidence_urls,
            repo_url, deploy_url, completion_notes, evidence_hash, handover_notes, status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'SUBMITTED')
          RETURNING *`,
          [
            milestone.id,
            milestone.project_id,
            req.user.id,
            summary,
            previewUrl || null,
            JSON.stringify(evidenceUrls),
            repoUrl || null,
            deployUrl || null,
            completionNotes || null,
            evidenceHash,
            handoverNotes || null,
          ]
        );

        if (fileIds.length) {
          await client.query(
            `UPDATE submission_files SET deliverable_id = $1
             WHERE id = ANY($2::uuid[]) AND milestone_id = $3`,
            [dRes.rows[0].id, fileIds, milestone.id]
          );
        }

        await client.query(
          `UPDATE milestones
           SET status = 'SUBMITTED', submitted_at = NOW(),
               review_window_expires_at = $2, review_window_notified_at = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [milestone.id, reviewWindowExpiresAt]
        );
        await client.query(
          `UPDATE projects SET status = 'IN_PROGRESS', updated_at = NOW() WHERE id = $1`,
          [milestone.project_id]
        );
        await client.query(
          `UPDATE escrows SET status = 'IN_PROGRESS', updated_at = NOW() WHERE project_id = $1`,
          [milestone.project_id]
        );

        // Notify the employer that work was submitted and the review window started.
        let clientUserId = milestone.client_id;
        if (!clientUserId && milestone.client_wallet_address) {
          const cRes = await client.query(
            'SELECT id FROM users WHERE wallet_address = $1',
            [milestone.client_wallet_address]
          );
          clientUserId = cRes.rows[0]?.id || null;
        }
        if (clientUserId) {
          await createNotification(
            {
              userId: clientUserId,
              projectId: milestone.project_id,
              type: 'SUBMISSION_RECEIVED',
              title: 'New work submission awaiting review',
              body: `${milestone.project_title}: "${milestone.title}" was submitted. Review window closes in ${reviewHours}h.`,
            },
            client
          );
        }

        return dRes.rows[0];
      });

      const linkedFiles = await query(
        'SELECT * FROM submission_files WHERE deliverable_id = $1 ORDER BY created_at ASC',
        [deliverable.id]
      );
      const formattedFiles = linkedFiles.rows.map((f) => ({
        id: f.id,
        originalName: f.original_name,
        mimeType: f.mime_type,
        sizeBytes: String(f.size_bytes),
        sha256: f.sha256,
        downloadUrl: `/api/submissions/files/${f.id}/download`,
      }));

      res.status(201).json({
        deliverable: {
          ...deliverable,
          files: formattedFiles,
          submissionId: deliverable.id,
          reviewWindowExpiresAt,
        },
        status: 'SUBMITTED',
        reviewWindowExpiresAt,
        verification,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/milestones/:id/revision',
  requireAuth,
  validateBody(
    z.object({
      reason: z.string().min(5).max(2000),
      txHash: z.string().length(64).optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.title AS project_title, p.client_id, p.client_wallet_address, a.terms_json,
                e.onchain_escrow_id, e.contract_id
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         LEFT JOIN agreements a ON a.id = m.agreement_id
         LEFT JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
      const milestone = mRes.rows[0];

      const isClient =
        milestone.client_id === req.user.id ||
        milestone.client_wallet_address === req.user.wallet_address;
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

      let verification = null;
      let onchainDeadlineAt = null;
      if (config.stellar.escrowContractId) {
        if (!req.validatedBody.txHash) {
          throw new AppError(400, 'On-chain request_revision transaction hash is required');
        }
        if (!milestone.onchain_escrow_id) {
          throw new AppError(409, 'Escrow has no on-chain id');
        }
        verification = await verifyContractInvocation(req.validatedBody.txHash, {
          method: 'request_revision',
          expectedArgs: [BigInt(milestone.onchain_escrow_id), milestone.milestone_index - 1],
        });
        const onchainMilestone = await getContractMilestoneState(
          milestone.onchain_escrow_id,
          milestone.milestone_index - 1
        );
        if (milestoneStatus(onchainMilestone.state) !== 'RevisionRequested') {
          throw new AppError(
            400,
            `On-chain milestone is not RevisionRequested (state: ${milestoneStatus(onchainMilestone.state) || 'unknown'})`
          );
        }
        if (onchainMilestone.state?.deadline) {
          onchainDeadlineAt = new Date(
            Number(onchainMilestone.state.deadline) * 1000
          ).toISOString();
        }
      }

      const updated = await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO revisions (milestone_id, requested_by, reason, status) VALUES ($1, $2, $3, 'OPEN')`,
          [milestone.id, req.user.id, req.validatedBody.reason]
        );
        await client.query(
          `UPDATE deliverables SET status = 'REVISION_REQUESTED', updated_at = NOW()
           WHERE id = (
             SELECT id FROM deliverables WHERE milestone_id = $1 ORDER BY submitted_at DESC LIMIT 1
           )`,
          [milestone.id]
        );
        const up = await client.query(
          `UPDATE milestones
           SET status = 'REVISION_REQUESTED', revisions_used = revisions_used + 1,
               due_at = COALESCE($2::timestamptz, due_at),
               review_window_expires_at = NULL,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [milestone.id, onchainDeadlineAt]
        );
        await createNotification(
          {
            userId: milestone.freelancer_id,
            projectId: milestone.project_id,
            type: 'REVISION_REQUESTED',
            title: 'Revision requested',
            body: `${milestone.project_title}: revision requested for "${milestone.title}" — ${req.validatedBody.reason.slice(0, 300)}`,
          },
          client
        );
        return up.rows[0];
      });

      res.json({ milestone: updated, verification });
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
        `SELECT m.*, p.freelancer_id, p.client_id, p.client_wallet_address, p.client_name, p.title AS project_title, p.asset_code, p.asset_address, p.network, fu.wallet_address AS freelancer_wallet, e.id AS escrow_id, e.status AS escrow_status, e.total_amount_units, e.released_amount_units, e.refunded_amount_units, e.onchain_escrow_id, e.contract_id
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN users fu ON fu.id = p.freelancer_id
         JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone or escrow not found');
      const m = mRes.rows[0];

      const isClient =
        m.client_id === req.user.id || m.client_wallet_address === req.user.wallet_address;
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
      let verification;
      let releasedAmountUnits;
      let refundedAmountUnits = null;
      let nextEscrowStatus;

      if (config.stellar.escrowContractId) {
        if (!m.onchain_escrow_id) {
          throw new AppError(409, 'Escrow has no on-chain id');
        }
        verification = await verifyContractInvocation(req.validatedBody.txHash, {
          method: 'approve_milestone',
          expectedArgs: [BigInt(m.onchain_escrow_id), m.milestone_index - 1],
        });

        const onchain = await getContractEscrowState(m.onchain_escrow_id);
        const state = onchain.state;
        const ms = (state.milestones || [])[m.milestone_index - 1];
        if (!ms) throw new AppError(400, 'On-chain milestone not found after release');
        if (milestoneStatus(ms) !== 'Approved') {
          throw new AppError(
            400,
            `On-chain milestone is not Approved (state: ${milestoneStatus(ms) || 'unknown'})`
          );
        }
        if (BigInt(ms.freelancer_award ?? 0) !== BigInt(m.amount_units)) {
          throw new AppError(400, 'On-chain released amount does not match the milestone amount');
        }
        if (BigInt(ms.client_award ?? 0) !== 0n) {
          throw new AppError(400, 'On-chain milestone unexpectedly includes a client refund');
        }

        const totals = computeEscrowTotals(state);
        releasedAmountUnits = totals.releasedAmountUnits;
        refundedAmountUnits = totals.refundedAmountUnits;
        nextEscrowStatus = allMilestonesFinal(state) ? 'COMPLETED' : 'IN_PROGRESS';
      } else {
        const newReleased = BigInt(m.released_amount_units) + BigInt(m.amount_units);
        releasedAmountUnits = newReleased.toString();
        nextEscrowStatus = newReleased >= BigInt(m.total_amount_units) ? 'COMPLETED' : 'IN_PROGRESS';
        verification = await verifyStellarTransaction(req.validatedBody.txHash);
      }

      const result = await withTransaction(async (client) => {
        const upM = await client.query(
          `UPDATE milestones
           SET status = 'RELEASED', approved_at = NOW(), released_at = $1, updated_at = NOW(),
               review_window_expires_at = NULL
           WHERE id = $2
           RETURNING *`,
          [verification.confirmedAt, m.id]
        );

        await client.query(
          `UPDATE deliverables SET status = 'APPROVED', updated_at = NOW()
           WHERE id = (
             SELECT id FROM deliverables WHERE milestone_id = $1 ORDER BY submitted_at DESC LIMIT 1
           )`,
          [m.id]
        );
        await client.query(
          `UPDATE revisions SET status = 'RESOLVED' WHERE milestone_id = $1 AND status = 'OPEN'`,
          [m.id]
        );
        await createNotification(
          {
            userId: m.freelancer_id,
            projectId: m.project_id,
            type: 'PAYMENT_RELEASED',
            title: 'Payment released on-chain',
            body: `${m.project_title}: "${m.title}" approved and ${m.amount_units} base units released via tx ${req.validatedBody.txHash.slice(0, 12)}…`,
          },
          client
        );

        // Unlock next milestone if present
        await client.query(
          `UPDATE milestones
           SET status = 'IN_PROGRESS', updated_at = NOW()
           WHERE project_id = $1 AND milestone_index = $2 AND status = 'LOCKED'`,
          [m.project_id, m.milestone_index + 1]
        );

        await client.query(
          `UPDATE escrows
           SET released_amount_units = $1,
               refunded_amount_units = COALESCE($4, refunded_amount_units),
               status = $2,
               updated_at = NOW()
           WHERE id = $3`,
          [releasedAmountUnits, nextEscrowStatus, m.escrow_id, refundedAmountUnits]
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
        const lineItems = [
          {
            description: m.title,
            quantity: '1',
            unitPriceUnits: m.amount_units,
            lineTotalUnits: m.amount_units,
          },
        ];
        await client.query(
          `INSERT INTO invoices (
            invoice_number, project_id, milestone_id, freelancer_id, client_id, client_name,
            project_title, milestone_title, asset_code, subtotal_units, discount_units, tax_bps,
            tax_units, total_units, description, line_items, status, issued_at, due_at, paid_at,
            tx_hash, freelancer_wallet, client_wallet, payment_instructions
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, 0, 0,
            0, $10, $11, $12, 'PAID', NOW(), NOW(), $13,
            $14, $15, $16, $17
          )`,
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
            `Milestone release: ${m.title}`,
            JSON.stringify(lineItems),
            verification.confirmedAt,
            req.validatedBody.txHash,
            m.freelancer_wallet,
            m.client_wallet_address,
            `Payment released on Stellar Testnet with transaction ${req.validatedBody.txHash}.`,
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

/**
 * Prepare the unsigned approve_milestone Soroban call for the client wallet.
 * The client signs it, submits via /api/stellar/submit, then records the
 * confirmed txHash with POST /milestones/:id/approve.
 */
router.post(
  '/milestones/:id/prepare-approve',
  requireAuth,
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.client_wallet_address, p.client_id, e.onchain_escrow_id, e.status AS escrow_status
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
      const m = mRes.rows[0];
      const isClient =
        m.client_id === req.user.id ||
        m.client_wallet_address === req.user.wallet_address;
      if (!isClient) throw new AppError(403, 'Only the project client can approve and release this milestone');
      if (m.status !== 'SUBMITTED') {
        throw new AppError(409, `Milestone must be SUBMITTED before release (current: ${m.status})`);
      }
      if (!m.onchain_escrow_id) {
        throw new AppError(409, 'Escrow has no on-chain id; create the escrow on-chain first');
      }
      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: req.user.wallet_address,
        method: 'approve_milestone',
        args: [scVal.u64(m.onchain_escrow_id), scVal.u32(m.milestone_index - 1)],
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

/**
 * Prepare the unsigned submit_milestone Soroban call for the freelancer wallet.
 */
router.post(
  '/milestones/:id/prepare-submit',
  requireAuth,
  validateBody(z.object({ evidenceHash: z.string().regex(/^[0-9a-fA-F]{64}$/) })),
  async (req, res, next) => {
    try {
      const mRes = await query(
        `SELECT m.*, p.freelancer_id, p.job_origin, p.freelancer_accepted_at, e.onchain_escrow_id
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
      const m = mRes.rows[0];
      if (m.freelancer_id !== req.user.id) {
        throw new AppError(403, 'Only the assigned freelancer can submit work');
      }
      if (m.job_origin === 'EMPLOYER_REQUEST' && !m.freelancer_accepted_at) {
        throw new AppError(409, 'Accept the funded job before submitting work');
      }
      if (!['IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status)) {
        throw new AppError(409, `Cannot submit milestone in status ${m.status}`);
      }
      if (!m.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
      const prepared = await prepareContractInvocationXdr({
        sourcePublicKey: req.user.wallet_address,
        method: 'submit_milestone',
        args: [
          scVal.u64(m.onchain_escrow_id),
          scVal.u32(m.milestone_index - 1),
          scVal.bytes32Hex(req.validatedBody.evidenceHash),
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

/**
 * Prepare the unsigned request_revision Soroban call for the client wallet.
 */
router.post('/milestones/:id/prepare-revision', requireAuth, async (req, res, next) => {
  try {
    const mRes = await query(
      `SELECT m.*, p.client_id, p.client_wallet_address, a.terms_json,
              e.onchain_escrow_id, e.contract_id
       FROM milestones m
       JOIN projects p ON p.id = m.project_id
       LEFT JOIN agreements a ON a.id = m.agreement_id
       LEFT JOIN escrows e ON e.project_id = p.id
       WHERE m.id = $1`,
      [req.params.id]
    );
    if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
    const m = mRes.rows[0];
    const isClient =
      m.client_id === req.user.id || m.client_wallet_address === req.user.wallet_address;
    if (!isClient) throw new AppError(403, 'Only the project client can request a revision');
    if (m.status !== 'SUBMITTED') {
      throw new AppError(409, `Revision can only be requested on a submitted milestone (current: ${m.status})`);
    }
    const maxRevisions = Number(m.terms_json?.revisionAllowance ?? 2);
    if (m.revisions_used >= maxRevisions) {
      throw new AppError(409, `Revision allowance (${maxRevisions}) exhausted`);
    }
    if (!m.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
    const prepared = await prepareContractInvocationXdr({
      sourcePublicKey: req.user.wallet_address,
      method: 'request_revision',
      args: [scVal.u64(m.onchain_escrow_id), scVal.u32(m.milestone_index - 1)],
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
});

/**
 * Prepare the unsigned claim_refund Soroban call for the client wallet.
 */
router.post('/milestones/:id/prepare-refund', requireAuth, async (req, res, next) => {
  try {
    const mRes = await query(
      `SELECT m.*, p.client_id, p.client_wallet_address, e.onchain_escrow_id, e.contract_id
       FROM milestones m
       JOIN projects p ON p.id = m.project_id
       JOIN escrows e ON e.project_id = p.id
       WHERE m.id = $1`,
      [req.params.id]
    );
    if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
    const m = mRes.rows[0];
    const isClient =
      m.client_id === req.user.id || m.client_wallet_address === req.user.wallet_address;
    if (!isClient) throw new AppError(403, 'Only the project client can claim a refund');
    if (!['IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status)) {
      throw new AppError(409, `Milestone is not eligible for refund in status ${m.status}`);
    }
    const termsRes = await query(
      `SELECT terms_json FROM agreements WHERE project_id = $1 ORDER BY version DESC LIMIT 1`,
      [m.project_id]
    );
    const graceHours = Number(termsRes.rows[0]?.terms_json?.gracePeriodHours ?? 48);
    const dueMs = new Date(m.due_at).getTime();
    if (Date.now() <= dueMs + graceHours * 3600 * 1000) {
      throw new AppError(
        409,
        'Refund is not yet eligible: the milestone deadline plus grace period has not expired'
      );
    }
    if (!m.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
    const prepared = await prepareContractInvocationXdr({
      sourcePublicKey: req.user.wallet_address,
      method: 'claim_refund',
      args: [scVal.u64(m.onchain_escrow_id), scVal.u32(m.milestone_index - 1)],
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
});

export default router;
