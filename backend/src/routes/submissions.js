import { Router } from 'express';
import fs from 'fs';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import {
  MAX_FILES_PER_SUBMISSION,
  validateFileMeta,
  writeUploadFile,
  resolveStoredPath,
  deleteStoredFile,
} from '../services/storageService.js';

const router = Router();

const uploadSchema = z.object({
  filename: z.string().min(1).max(255),
  mimeType: z.string().max(127).optional().default(''),
  dataBase64: z.string().min(1).max(12_000_000),
});

async function loadMilestoneForUpload(milestoneId, user) {
  const { rows } = await query(
    `SELECT m.*, p.freelancer_id, p.title AS project_title
     FROM milestones m JOIN projects p ON p.id = m.project_id
     WHERE m.id = $1`,
    [milestoneId]
  );
  if (!rows.length) throw new AppError(404, 'Milestone not found');
  const m = rows[0];
  if (m.freelancer_id !== user.id) {
    throw new AppError(403, 'Only the assigned freelancer can upload submission files');
  }
  if (!['IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status)) {
    throw new AppError(409, `Files cannot be uploaded while milestone is ${m.status}`);
  }
  const esc = await query(
    `SELECT status FROM escrows WHERE project_id = $1`,
    [m.project_id]
  );
  if (!esc.rows.length || !['FUNDED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(esc.rows[0].status)) {
    throw new AppError(409, 'Escrow must be funded before uploading deliverables');
  }
  return m;
}

export function serializeSubmissionFile(row) {
  return {
    id: row.id,
    deliverableId: row.deliverable_id,
    milestoneId: row.milestone_id,
    projectId: row.project_id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: String(row.size_bytes),
    sha256: row.sha256,
    createdAt: row.created_at,
    downloadUrl: `/api/submissions/files/${row.id}/download`,
  };
}

/**
 * Upload a deliverable file (base64 JSON, max 8MB) for the assigned freelancer.
 * Files are stored with random names and only linked to a submission when the
 * freelancer submits the milestone evidence.
 */
router.post(
  '/milestones/:id/files',
  requireAuth,
  validateBody(uploadSchema),
  async (req, res, next) => {
    try {
      const milestone = await loadMilestoneForUpload(req.params.id, req.user);
      const pending = await query(
        `SELECT COUNT(*)::int AS count FROM submission_files
         WHERE milestone_id = $1 AND uploaded_by = $2 AND deliverable_id IS NULL`,
        [milestone.id, req.user.id]
      );
      if (pending.rows[0].count >= MAX_FILES_PER_SUBMISSION) {
        throw new AppError(
          400,
          `A submission can include at most ${MAX_FILES_PER_SUBMISSION} uploaded files`
        );
      }

      const validated = validateFileMeta({
        filename: req.validatedBody.filename,
        mimeType: req.validatedBody.mimeType,
        dataBase64: req.validatedBody.dataBase64,
      });
      const stored = writeUploadFile({ buffer: validated.buffer, ext: validated.ext });

      try {
        const { rows } = await query(
          `INSERT INTO submission_files (
            deliverable_id, milestone_id, project_id, uploaded_by,
            original_name, stored_name, storage_key, mime_type, size_bytes, sha256
          ) VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING *`,
          [
            milestone.id,
            milestone.project_id,
            req.user.id,
            validated.originalName,
            stored.storedName,
            stored.storageKey,
            validated.mime,
            validated.sizeBytes,
            validated.sha256,
          ]
        );
        res.status(201).json({ file: serializeSubmissionFile(rows[0]) });
      } catch (err) {
        deleteStoredFile(stored.storageKey);
        throw err;
      }
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/milestones/:id/files/:fileId', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT sf.*, m.status AS milestone_status, p.freelancer_id
       FROM submission_files sf
       JOIN milestones m ON m.id = sf.milestone_id
       JOIN projects p ON p.id = sf.project_id
       WHERE sf.id = $1 AND sf.milestone_id = $2`,
      [req.params.fileId, req.params.id]
    );
    if (!rows.length) throw new AppError(404, 'File not found');
    const file = rows[0];
    if (file.freelancer_id !== req.user.id || file.uploaded_by !== req.user.id) {
      throw new AppError(403, 'Only the uploader can remove this file');
    }
    if (file.deliverable_id) {
      throw new AppError(409, 'File is already attached to a submitted delivery');
    }
    if (!['IN_PROGRESS', 'REVISION_REQUESTED'].includes(file.milestone_status)) {
      throw new AppError(409, 'Milestone is no longer accepting file changes');
    }
    await query('DELETE FROM submission_files WHERE id = $1', [file.id]);
    deleteStoredFile(file.storage_key);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

/**
 * View the full submission history for a milestone (freelancer + employer).
 */
router.get('/milestones/:id/submissions', requireAuth, async (req, res, next) => {
  try {
    const mRes = await query(
      `SELECT m.*, p.freelancer_id, p.client_id, p.client_wallet_address
       FROM milestones m JOIN projects p ON p.id = m.project_id
       WHERE m.id = $1`,
      [req.params.id]
    );
    if (!mRes.rows.length) throw new AppError(404, 'Milestone not found');
    const m = mRes.rows[0];
    const isParty =
      m.freelancer_id === req.user.id ||
      m.client_id === req.user.id ||
      m.client_wallet_address === req.user.wallet_address ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isParty) throw new AppError(403, 'Access denied to these submissions');

    const subs = await query(
      `SELECT d.*, u.username AS submitted_by_username, u.wallet_address AS submitted_by_wallet
       FROM deliverables d
       JOIN users u ON u.id = d.submitted_by
       WHERE d.milestone_id = $1
       ORDER BY d.submitted_at DESC`,
      [m.id]
    );
    const files = await query(
      `SELECT * FROM submission_files
       WHERE milestone_id = $1 AND deliverable_id IS NOT NULL
       ORDER BY created_at ASC`,
      [m.id]
    );
    const byDeliverable = new Map();
    for (const f of files.rows) {
      const list = byDeliverable.get(f.deliverable_id) || [];
      list.push(serializeSubmissionFile(f));
      byDeliverable.set(f.deliverable_id, list);
    }
    res.json({
      submissions: subs.rows.map((d) => ({
        ...d,
        evidence_urls: Array.isArray(d.evidence_urls) ? d.evidence_urls : [],
        files: byDeliverable.get(d.id) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Employer/participant submission list for a project.
 */
router.get('/projects/:id/submissions', requireAuth, async (req, res, next) => {
  try {
    const pRes = await query(
      `SELECT p.*, u.username AS freelancer_name
       FROM projects p JOIN users u ON u.id = p.freelancer_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!pRes.rows.length) throw new AppError(404, 'Project not found');
    const p = pRes.rows[0];
    const isParty =
      p.freelancer_id === req.user.id ||
      p.client_id === req.user.id ||
      p.client_wallet_address === req.user.wallet_address ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isParty) throw new AppError(403, 'Access denied to this project');

    const subs = await query(
      `SELECT d.*, m.title AS milestone_title, m.milestone_index, u.username AS submitted_by_username
       FROM deliverables d
       JOIN milestones m ON m.id = d.milestone_id
       JOIN users u ON u.id = d.submitted_by
       WHERE d.project_id = $1
       ORDER BY d.submitted_at DESC`,
      [p.id]
    );
    const files = await query(
      `SELECT * FROM submission_files
       WHERE project_id = $1 AND deliverable_id IS NOT NULL
       ORDER BY created_at ASC`,
      [p.id]
    );
    const byDeliverable = new Map();
    for (const f of files.rows) {
      const list = byDeliverable.get(f.deliverable_id) || [];
      list.push(serializeSubmissionFile(f));
      byDeliverable.set(f.deliverable_id, list);
    }
    res.json({
      submissions: subs.rows.map((d) => ({
        ...d,
        evidence_urls: Array.isArray(d.evidence_urls) ? d.evidence_urls : [],
        files: byDeliverable.get(d.id) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Authorized file download. Files are never publicly served; only project
 * participants (or resolver/admin) can download attachments.
 */
router.get('/submissions/files/:fileId/download', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT sf.*, p.freelancer_id, p.client_id, p.client_wallet_address
       FROM submission_files sf
       JOIN projects p ON p.id = sf.project_id
       WHERE sf.id = $1`,
      [req.params.fileId]
    );
    if (!rows.length) throw new AppError(404, 'File not found');
    const file = rows[0];
    const isParty =
      file.freelancer_id === req.user.id ||
      file.client_id === req.user.id ||
      file.client_wallet_address === req.user.wallet_address ||
      (file.uploaded_by === req.user.id && !file.deliverable_id) ||
      ['resolver', 'admin'].includes(req.user.role);
    if (!isParty) throw new AppError(403, 'Access denied to this file');

    const fullPath = resolveStoredPath(file.storage_key);
    const asciiName = String(file.original_name).replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    res.setHeader('Content-Type', file.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(file.size_bytes));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.original_name)}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    next(err);
  }
});

export default router;
