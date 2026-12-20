import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { assertValidStellarPublicKey, verifyPaymentTransaction } from '../services/stellarService.js';
import {
  computeInvoiceTotals,
  deriveInvoiceStatus,
  parseUnits,
} from '../services/invoiceService.js';
import { generateInvoicePdf } from '../services/invoicePdf.js';
import { config } from '../config/env.js';

const router = Router();

const integerString = z.string().regex(/^\d+$/, 'Must be an integer base-unit string');

const lineItemSchema = z.object({
  description: z.string().min(1).max(300),
  quantity: z
    .union([z.string().regex(/^\d+$/, 'Quantity must be a positive integer'), z.number().int().positive()])
    .transform((v) => String(v)),
  unitPriceUnits: integerString,
});

const createInvoiceSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  milestoneId: z.string().uuid().nullable().optional(),
  clientName: z.string().min(1).max(160),
  clientWalletAddress: z.string().min(56).max(64).nullable().optional(),
  projectName: z.string().min(1).max(200),
  description: z.string().max(5000).optional().default(''),
  issueDate: z.string().datetime().optional(),
  dueDate: z.string().datetime(),
  lineItems: z.array(lineItemSchema).min(1).max(50),
  discountUnits: integerString.default('0'),
  taxBps: z.number().int().min(0).max(10000).default(0),
  assetCode: z.enum(['USDC', 'XLM']),
  paymentInstructions: z.string().max(2000).optional(),
});

const updateInvoiceSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  milestoneId: z.string().uuid().nullable().optional(),
  clientName: z.string().min(1).max(160).optional(),
  clientWalletAddress: z.string().min(56).max(64).nullable().optional(),
  projectName: z.string().min(1).max(200).optional(),
  description: z.string().max(5000).optional(),
  issueDate: z.string().datetime().optional(),
  dueDate: z.string().datetime().optional(),
  lineItems: z.array(lineItemSchema).min(1).max(50).optional(),
  discountUnits: integerString.optional(),
  taxBps: z.number().int().min(0).max(10000).optional(),
  assetCode: z.enum(['USDC', 'XLM']).optional(),
  paymentInstructions: z.string().max(2000).optional(),
});

const paymentSchema = z.object({
  txHash: z.string().regex(/^[0-9a-fA-F]{64}$/, 'txHash must be a 64-character hex string'),
  amountUnits: integerString.optional(),
  payerWallet: z.string().min(56).max(64).optional(),
});

function normalizeOptionalWallet(address) {
  if (!address) return null;
  const normalized = address.trim().toUpperCase();
  assertValidStellarPublicKey(normalized);
  return normalized;
}

function serializeInvoice(row, { payments = [], escrow = null, milestones = [] } = {}) {
  const totalUnits = BigInt(row.total_units);
  const paidUnits = payments
    .filter((p) => p.status === 'CONFIRMED')
    .reduce((sum, p) => sum + BigInt(p.amount_units), 0n);
  const balanceUnits = totalUnits > paidUnits ? totalUnits - paidUnits : 0n;
  const dueMs = new Date(row.due_at).getTime();
  const isOverdue =
    !['PAID', 'CANCELLED', 'DRAFT'].includes(row.status) &&
    balanceUnits > 0n &&
    Number.isFinite(dueMs) &&
    dueMs < Date.now();

  const securedOnEscrow = escrow
    ? BigInt(escrow.total_amount_units) -
      BigInt(escrow.released_amount_units) -
      BigInt(escrow.refunded_amount_units)
    : null;

  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    status: row.status,
    freelancerId: row.freelancer_id,
    freelancerWallet: row.freelancer_wallet,
    freelancerUsername: row.freelancer_username || null,
    clientId: row.client_id,
    clientWallet: row.client_wallet,
    clientName: row.client_name,
    projectId: row.project_id,
    milestoneId: row.milestone_id,
    projectName: row.project_title,
    milestoneTitle: row.milestone_title,
    description: row.description || '',
    issueDate: row.issued_at,
    dueDate: row.due_at,
    paidAt: row.paid_at,
    viewedAt: row.viewed_at,
    cancelledAt: row.cancelled_at,
    lineItems: Array.isArray(row.line_items) ? row.line_items : [],
    subtotalUnits: row.subtotal_units,
    discountUnits: row.discount_units || '0',
    taxBps: Number(row.tax_bps || 0),
    taxUnits: row.tax_units || '0',
    totalUnits: row.total_units,
    assetCode: row.asset_code,
    paymentInstructions: row.payment_instructions || '',
    shareToken: row.share_token || null,
    txHash: row.tx_hash || null,
    paidUnits: paidUnits.toString(),
    balanceUnits: balanceUnits.toString(),
    isOverdue,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    payments: payments.map((p) => ({
      id: p.id,
      amountUnits: p.amount_units,
      assetCode: p.asset_code,
      txHash: p.tx_hash,
      payerWallet: p.payer_wallet,
      status: p.status,
      ledger: p.ledger,
      paidAt: p.paid_at,
      createdAt: p.created_at,
    })),
    escrow: escrow
      ? {
          id: escrow.id,
          status: escrow.status,
          contractId: escrow.contract_id,
          onchainEscrowId: escrow.onchain_escrow_id,
          assetCode: escrow.asset_code,
          network: escrow.network,
          totalAmountUnits: escrow.total_amount_units,
          releasedAmountUnits: escrow.released_amount_units,
          refundedAmountUnits: escrow.refunded_amount_units,
          securedAmountUnits: securedOnEscrow.toString(),
          fundedAt: escrow.funded_at,
          fundedTxHash: escrow.funded_tx_hash,
          agreementHash: escrow.agreement_hash,
          isFunded: escrow.status !== 'CREATED',
        }
      : null,
    projectMilestones: milestones.map((m) => ({
      id: m.id,
      index: m.milestone_index,
      title: m.title,
      status: m.status,
      amountUnits: m.amount_units,
      dueAt: m.due_at,
      releasedAt: m.released_at,
    })),
  };
}

async function loadInvoiceRow(id) {
  const { rows } = await query(
    `SELECT i.*, u.username AS freelancer_username
     FROM invoices i
     LEFT JOIN users u ON u.id = i.freelancer_id
     WHERE i.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function hydrateFullInvoice(id) {
  const row = await loadInvoiceRow(id);
  if (!row) return null;
  const [paymentsRes, escrowRes, milestonesRes] = await Promise.all([
    query('SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY paid_at DESC', [id]),
    row.project_id
      ? query('SELECT * FROM escrows WHERE project_id = $1', [row.project_id])
      : Promise.resolve({ rows: [] }),
    row.project_id
      ? query(
          'SELECT id, milestone_index, title, status, amount_units, due_at, released_at FROM milestones WHERE project_id = $1 ORDER BY milestone_index ASC',
          [row.project_id]
        )
      : Promise.resolve({ rows: [] }),
  ]);
  const payments = paymentsRes.rows;

  // Keep status consistent with verified payment totals + due date
  if (!['DRAFT', 'CANCELLED'].includes(row.status)) {
    const paidSum = payments
      .filter((p) => p.status === 'CONFIRMED')
      .reduce((sum, p) => sum + BigInt(p.amount_units), 0n);
    const derived = deriveInvoiceStatus({
      currentStatus: row.status,
      totalUnits: row.total_units,
      paidUnits: paidSum.toString(),
      dueDate: row.due_at,
    });
    if (derived !== row.status) {
      await query(
        `UPDATE invoices
         SET status = $1::text,
             paid_at = CASE WHEN $1::text = 'PAID' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
             updated_at = NOW()
         WHERE id = $2`,
        [derived, id]
      );
      row.status = derived;
    }
  }

  return serializeInvoice(row, {
    payments,
    escrow: escrowRes.rows[0] || null,
    milestones: milestonesRes.rows,
  });
}

function assertInvoiceParticipant(row, user) {
  const allowed =
    row.freelancer_id === user.id ||
    row.client_id === user.id ||
    row.freelancer_wallet === user.wallet_address ||
    row.client_wallet === user.wallet_address;
  if (!allowed) throw new AppError(403, 'Access denied to this invoice');
}

function canBeViewedPublicly(row) {
  return row.share_token && row.status !== 'DRAFT';
}

async function refreshOverdueStatuses() {
  await query(
    `UPDATE invoices SET status = 'OVERDUE', updated_at = NOW()
     WHERE status IN ('SENT', 'VIEWED') AND due_at < NOW()`
  );
}

async function resolveProjectContext(body, user, current = null) {
  const projectId = body.projectId !== undefined ? body.projectId : current?.project_id || null;
  if (!projectId) return { project: null, milestone: null };

  const projRes = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (!projRes.rows.length) throw new AppError(404, 'Linked project not found');
  const project = projRes.rows[0];
  const isOwner = project.freelancer_id === user.id;
  if (!isOwner) {
    throw new AppError(403, 'Only the project freelancer can link this project to an invoice');
  }
  const milestoneId =
    body.milestoneId !== undefined ? body.milestoneId : current?.milestone_id || null;
  let milestone = null;
  if (milestoneId) {
    const mRes = await query(
      'SELECT * FROM milestones WHERE id = $1 AND project_id = $2',
      [milestoneId, projectId]
    );
    if (!mRes.rows.length) throw new AppError(404, 'Linked milestone not found on project');
    milestone = mRes.rows[0];
  }
  return { project, milestone };
}

async function generateUniqueInvoiceNumber() {
  const year = new Date().getFullYear();
  for (let i = 0; i < 8; i++) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `IP-${year}-${suffix}`;
    const existing = await query('SELECT 1 FROM invoices WHERE invoice_number = $1', [candidate]);
    if (!existing.rows.length) return candidate;
  }
  return `IP-${year}-${Date.now().toString(36).toUpperCase()}`;
}

async function resolveClientId(clientWallet) {
  if (!clientWallet) return null;
  const { rows } = await query('SELECT id FROM users WHERE wallet_address = $1', [clientWallet]);
  return rows[0]?.id || null;
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    await refreshOverdueStatuses();
    const statusFilter = req.query.status;
    const params = [req.user.id, req.user.wallet_address];
    let where = '(i.freelancer_id = $1 OR i.client_id = $1 OR i.freelancer_wallet = $2 OR i.client_wallet = $2)';
    if (statusFilter && statusFilter !== 'ALL') {
      params.push(statusFilter);
      where += ` AND i.status = $${params.length}`;
    }

    const { rows } = await query(
      `SELECT i.*, u.username AS freelancer_username, e.status AS escrow_status,
              COALESCE((SELECT SUM(p.amount_units) FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status = 'CONFIRMED'), 0) AS paid_units
       FROM invoices i
       LEFT JOIN users u ON u.id = i.freelancer_id
       LEFT JOIN escrows e ON e.project_id = i.project_id
       WHERE ${where}
       ORDER BY i.issued_at DESC, i.created_at DESC`,
      params
    );

    const invoices = rows.map((row) => {
      const base = serializeInvoice(row);
      const paid = BigInt(row.paid_units || 0);
      const total = BigInt(row.total_units);
      return {
        ...base,
        paidUnits: paid.toString(),
        balanceUnits: (total > paid ? total - paid : 0n).toString(),
        consideredEscrow: row.escrow_status || null,
      };
    });
    res.json({ invoices });
  } catch (err) {
    next(err);
  }
});

// Public share link (no auth): displays the invoice and marks it VIEWED once.
// Public PDF download for a shared invoice link (no auth, token-gated)
router.get('/share/:token/pdf', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT i.id FROM invoices i WHERE i.share_token = $1`,
      [req.params.token]
    );
    if (!rows.length) throw new AppError(404, 'Shared invoice not found');
    const invoice = await hydrateFullInvoice(rows[0].id);
    if (!invoice || invoice.status === 'DRAFT') {
      throw new AppError(404, 'Shared invoice not found or not yet issued');
    }
    const pdf = await generateInvoicePdf(invoice);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf"`
    );
    res.setHeader('Content-Length', String(pdf.length));
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

router.get('/share/:token', async (req, res, next) => {
  try {
    await refreshOverdueStatuses();
    const { rows } = await query(
      `SELECT i.*, u.username AS freelancer_username
       FROM invoices i LEFT JOIN users u ON u.id = i.freelancer_id
       WHERE i.share_token = $1`,
      [req.params.token]
    );
    if (!rows.length || !canBeViewedPublicly(rows[0])) {
      throw new AppError(404, 'Shared invoice not found or not yet issued');
    }
    const row = rows[0];
    if (row.status === 'SENT') {
      await query(
        `UPDATE invoices SET status = 'VIEWED', viewed_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'SENT'`,
        [row.id]
      );
    }
    const invoice = await hydrateFullInvoice(row.id);
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, validateBody(createInvoiceSchema), async (req, res, next) => {
  try {
    const body = req.validatedBody;
    const clientWallet = normalizeOptionalWallet(body.clientWalletAddress);
    const clientId = await resolveClientId(clientWallet);
    const { project, milestone } = await resolveProjectContext(body, req.user);

    const effectiveClientWallet = clientWallet || project?.client_wallet_address || null;
    const effectiveClientName =
      body.clientName || project?.client_name || 'Client';

    const totals = computeInvoiceTotals({
      lineItems: body.lineItems,
      discountUnits: body.discountUnits,
      taxBps: body.taxBps,
    });

    const invoiceNumber = await generateUniqueInvoiceNumber();
    const assetLabel = body.assetCode;
    const paymentInstructions =
      body.paymentInstructions?.trim() ||
      `Send ${assetLabel} on Stellar Testnet to ${req.user.wallet_address} and include memo ${invoiceNumber}.`;

    const { rows } = await query(
      `INSERT INTO invoices (
        invoice_number, project_id, milestone_id, freelancer_id, client_id,
        client_name, project_title, milestone_title, asset_code,
        subtotal_units, discount_units, tax_bps, tax_units, total_units,
        description, line_items, status, issued_at, due_at,
        freelancer_wallet, client_wallet, payment_instructions
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9,
        $10, $11, $12, $13, $14,
        $15, $16, 'DRAFT', COALESCE($17, NOW()), $18,
        $19, $20, $21
      ) RETURNING *`,
      [
        invoiceNumber,
        project?.id || null,
        milestone?.id || null,
        req.user.id,
        clientId,
        effectiveClientName,
        project?.title || body.projectName,
        milestone?.title || null,
        body.assetCode,
        totals.subtotalUnits,
        totals.discountUnits,
        totals.taxBps,
        totals.taxUnits,
        totals.totalUnits,
        body.description || '',
        JSON.stringify(totals.lineItems),
        body.issueDate || null,
        body.dueDate,
        req.user.wallet_address,
        effectiveClientWallet,
        paymentInstructions,
      ]
    );

    const invoice = await hydrateFullInvoice(rows[0].id);
    res.status(201).json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    await refreshOverdueStatuses();
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    assertInvoiceParticipant(row, req.user);
    const invoice = await hydrateFullInvoice(row.id);
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireAuth, validateBody(updateInvoiceSchema), async (req, res, next) => {
  try {
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    if (row.freelancer_id !== req.user.id) {
      throw new AppError(403, 'Only the invoice owner can edit this invoice');
    }
    if (row.status !== 'DRAFT') {
      throw new AppError(409, 'Only DRAFT invoices can be edited');
    }

    const body = req.validatedBody;
    const { project, milestone } = await resolveProjectContext(body, req.user, row);

    const lineItems =
      body.lineItems ||
      (Array.isArray(row.line_items) ? row.line_items : []).map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unitPriceUnits: item.unitPriceUnits,
      }));
    const totals = computeInvoiceTotals({
      lineItems,
      discountUnits: body.discountUnits ?? row.discount_units ?? '0',
      taxBps: body.taxBps ?? row.tax_bps ?? 0,
    });

    let clientWallet = row.client_wallet;
    if (body.clientWalletAddress !== undefined) {
      clientWallet =
        normalizeOptionalWallet(body.clientWalletAddress) ||
        project?.client_wallet_address ||
        null;
    }
    const clientId = await resolveClientId(clientWallet);
    const assetCode = body.assetCode || row.asset_code;
    const invoiceNumber = row.invoice_number;
    const paymentInstructions =
      body.paymentInstructions !== undefined
        ? body.paymentInstructions
        : row.payment_instructions ||
          `Send ${assetCode} on Stellar Testnet to ${req.user.wallet_address} and include memo ${invoiceNumber}.`;

    const { rows } = await query(
      `UPDATE invoices SET
        project_id = $1,
        milestone_id = $2,
        client_id = $3,
        client_name = $4,
        project_title = $5,
        milestone_title = $6,
        asset_code = $7,
        subtotal_units = $8,
        discount_units = $9,
        tax_bps = $10,
        tax_units = $11,
        total_units = $12,
        description = $13,
        line_items = $14,
        issued_at = $15,
        due_at = $16,
        client_wallet = $17,
        payment_instructions = $18,
        updated_at = NOW()
       WHERE id = $19
       RETURNING *`,
      [
        body.projectId !== undefined ? project?.id || null : row.project_id,
        body.milestoneId !== undefined ? milestone?.id || null : row.milestone_id,
        clientId,
        body.clientName ?? row.client_name,
        body.projectName ?? row.project_title,
        milestone?.title ?? row.milestone_title,
        assetCode,
        totals.subtotalUnits,
        totals.discountUnits,
        totals.taxBps,
        totals.taxUnits,
        totals.totalUnits,
        body.description ?? row.description ?? '',
        JSON.stringify(totals.lineItems),
        body.issueDate || row.issued_at,
        body.dueDate || row.due_at,
        clientWallet,
        paymentInstructions,
        row.id,
      ]
    );

    const invoice = await hydrateFullInvoice(rows[0].id);
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send', requireAuth, async (req, res, next) => {
  try {
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    if (row.freelancer_id !== req.user.id) {
      throw new AppError(403, 'Only the invoice owner can send this invoice');
    }
    if (['PAID', 'CANCELLED'].includes(row.status)) {
      throw new AppError(409, `Cannot share an invoice in status ${row.status}`);
    }
    if (!row.client_wallet && !row.client_id) {
      throw new AppError(400, 'Add a client Stellar wallet address before sending this invoice');
    }
    const shareToken = row.share_token || crypto.randomBytes(24).toString('hex');
    const nextStatus = row.status === 'DRAFT' ? 'SENT' : row.status;
    const { rows } = await query(
      `UPDATE invoices
       SET status = $1, share_token = $2, updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [nextStatus, shareToken, row.id]
    );
    const invoice = await hydrateFullInvoice(rows[0].id);
    res.json({
      invoice,
      shareToken,
      shareUrl: `${config.frontendUrl}/invoice/${shareToken}`,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/view', requireAuth, async (req, res, next) => {
  try {
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    assertInvoiceParticipant(row, req.user);
    if (row.status === 'SENT') {
      await query(
        `UPDATE invoices SET status = 'VIEWED', viewed_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'SENT'`,
        [row.id]
      );
    }
    const invoice = await hydrateFullInvoice(row.id);
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    if (row.freelancer_id !== req.user.id) {
      throw new AppError(403, 'Only the invoice owner can cancel this invoice');
    }
    if (['PAID', 'CANCELLED'].includes(row.status)) {
      throw new AppError(409, `Invoice is already ${row.status}`);
    }
    await query(
      `UPDATE invoices SET status = 'CANCELLED', cancelled_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [row.id]
    );
    const invoice = await hydrateFullInvoice(row.id);
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/payments', requireAuth, async (req, res, next) => {
  try {
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    assertInvoiceParticipant(row, req.user);
    const { rows } = await query(
      'SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY paid_at DESC',
      [row.id]
    );
    res.json({ payments: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/payments', requireAuth, validateBody(paymentSchema), async (req, res, next) => {
  try {
    const { txHash, amountUnits, payerWallet } = req.validatedBody;
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    assertInvoiceParticipant(row, req.user);
    if (['DRAFT', 'CANCELLED', 'PAID'].includes(row.status)) {
      throw new AppError(409, `Cannot record a payment against an invoice in status ${row.status}`);
    }
    if (!row.freelancer_wallet) {
      throw new AppError(400, 'Invoice has no destination wallet for payment verification');
    }

    const existingTx = await query(
      'SELECT 1 FROM invoice_payments WHERE tx_hash = $1',
      [txHash]
    );
    if (existingTx.rows.length) {
      throw new AppError(409, 'This Stellar transaction has already been recorded');
    }

    const paymentsRes = await query(
      `SELECT COALESCE(SUM(amount_units), 0) AS paid FROM invoice_payments
       WHERE invoice_id = $1 AND status = 'CONFIRMED'`,
      [row.id]
    );
    const paidBefore = BigInt(paymentsRes.rows[0].paid);
    const total = BigInt(row.total_units);
    const remaining = total - paidBefore;
    if (remaining <= 0n) throw new AppError(409, 'Invoice is already fully paid');

    const amount = amountUnits ? parseUnits(amountUnits, 'amountUnits') : remaining;
    if (amount <= 0n) throw new AppError(400, 'Payment amount must be positive');
    if (amount > remaining) {
      throw new AppError(400, 'Payment amount exceeds the outstanding invoice balance');
    }

    // Mandatory on-chain verification of destination, asset, amount & finality
    const { verification, operation, amountUnits: verifiedOpUnits } =
      await verifyPaymentTransaction(txHash, {
        destination: row.freelancer_wallet,
        assetCode: row.asset_code,
        amountUnits: amount.toString(),
      });

    const updatedInvoice = await withTransaction(async (client) => {
      const payer = payerWallet ? payerWallet.trim().toUpperCase() : null;
      await client.query(
        `INSERT INTO invoice_payments (
          invoice_id, amount_units, asset_code, tx_hash, payer_wallet, status, ledger, paid_at, raw_rpc_json
        ) VALUES ($1, $2, $3, $4, $5, 'CONFIRMED', $6, $7, $8)`,
        [
          row.id,
          amount.toString(),
          row.asset_code,
          txHash,
          payer,
          verification.ledger || null,
          verification.confirmedAt,
          JSON.stringify({ verification: verification.raw, operation, amountUnits: verifiedOpUnits }),
        ]
      );

      const paidNow = paidBefore + amount;
      const nextStatus = paidNow >= total ? 'PAID' : 'PARTIALLY_PAID';
      const up = await client.query(
        `UPDATE invoices
         SET status = $1::varchar,
             paid_at = CASE WHEN $1::varchar = 'PAID'::varchar THEN $2 ELSE paid_at END,
             tx_hash = $3,
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [nextStatus, verification.confirmedAt, txHash, row.id]
      );
      return up.rows[0];
    });

    const invoice = await hydrateFullInvoice(updatedInvoice.id);
    res.status(201).json({ invoice, verification });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/pdf', requireAuth, async (req, res, next) => {
  try {
    const row = await loadInvoiceRow(req.params.id);
    if (!row) throw new AppError(404, 'Invoice not found');
    assertInvoiceParticipant(row, req.user);
    const invoice = await hydrateFullInvoice(row.id);
    const pdf = await generateInvoicePdf(invoice);
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf"`
    );
    res.setHeader('Content-Length', String(pdf.length));
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

export default router;
