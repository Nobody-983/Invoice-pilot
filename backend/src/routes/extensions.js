import { Router } from 'express';
import {
  Keypair,
  StrKey,
  TransactionBuilder,
  scValToNative,
} from '@stellar/stellar-sdk';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { config } from '../config/env.js';
import {
  extractContractInvocation,
  prepareContractInvocationXdr,
  submitSignedTransaction,
  verifyContractInvocation,
  getContractMilestoneState,
  getLatestLedgerSequence,
  scVal,
} from '../services/stellarService.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();

async function loadExtensionContext(extensionId) {
  const { rows } = await query(
    `SELECT de.*, m.milestone_index, m.title AS milestone_title, m.due_at, m.status AS milestone_status,
            p.title AS project_title, p.freelancer_id, p.client_id, p.client_wallet_address,
            e.onchain_escrow_id, e.status AS escrow_status,
            fu.wallet_address AS freelancer_wallet
     FROM deadline_extensions de
     JOIN milestones m ON m.id = de.milestone_id
     JOIN projects p ON p.id = de.project_id
     LEFT JOIN escrows e ON e.project_id = p.id
     JOIN users fu ON fu.id = p.freelancer_id
     WHERE de.id = $1`,
    [extensionId]
  );
  if (!rows.length) throw new AppError(404, 'Deadline extension request not found');
  return rows[0];
}

function partyRoleFor(ext, user) {
  const isClient =
    ext.client_id === user.id ||
    String(ext.client_wallet_address).toUpperCase() === String(user.wallet_address).toUpperCase();
  const isFreelancer = ext.freelancer_id === user.id;
  if (isClient && isFreelancer) return 'both';
  if (isClient) return 'client';
  if (isFreelancer) return 'freelancer';
  return null;
}

function assertParty(ext, user) {
  const role = partyRoleFor(ext, user);
  if (!role) throw new AppError(403, 'Only the employer or freelancer of this project can manage extensions');
  return role;
}

function serializeExtension(ext, { includeXdr = false } = {}) {
  const signedBy = Array.isArray(ext.signed_by_wallets) ? ext.signed_by_wallets : [];
  return {
    id: ext.id,
    projectId: ext.project_id,
    milestoneId: ext.milestone_id,
    milestoneIndex: ext.milestone_index,
    milestoneTitle: ext.milestone_title,
    projectTitle: ext.project_title,
    requestedBy: ext.requested_by,
    requestedByWallet: ext.requested_by_wallet || null,
    oldDeadlineAt: ext.old_deadline_at,
    newDeadlineAt: ext.new_deadline_at,
    reason: ext.reason,
    status: ext.status,
    freelancerAcceptedAt: ext.freelancer_accepted_at,
    clientAcceptedAt: ext.client_accepted_at,
    signedByWallets: signedBy,
    onchainTxHash: ext.onchain_tx_hash,
    createdAt: ext.created_at,
    updatedAt: ext.updated_at,
    // snake_case aliases keep the response compatible with hydrated project rows
    project_id: ext.project_id,
    milestone_id: ext.milestone_id,
    milestone_index: ext.milestone_index,
    milestone_title: ext.milestone_title,
    project_title: ext.project_title,
    requested_by: ext.requested_by,
    requested_by_wallet: ext.requested_by_wallet || null,
    old_deadline_at: ext.old_deadline_at,
    new_deadline_at: ext.new_deadline_at,
    freelancer_accepted_at: ext.freelancer_accepted_at,
    client_accepted_at: ext.client_accepted_at,
    signed_by_wallets: signedBy,
    onchain_tx_hash: ext.onchain_tx_hash,
    created_at: ext.created_at,
    updated_at: ext.updated_at,
    ...(includeXdr ? { signedXdr: ext.signed_xdr || null, signed_xdr: ext.signed_xdr || null } : {}),
  };
}

function deepContainsBytes(value, targetBuf) {
  if (!value) return false;
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return Buffer.from(value).equals(targetBuf);
  }
  if (value instanceof Map) {
    return [...value.entries()].some(
      ([k, v]) => deepContainsBytes(k, targetBuf) || deepContainsBytes(v, targetBuf)
    );
  }
  if (Array.isArray(value)) return value.some((v) => deepContainsBytes(v, targetBuf));
  if (typeof value === 'object') {
    return Object.values(value).some((v) => deepContainsBytes(v, targetBuf));
  }
  return false;
}

/**
 * Verify a signed XDR carries a signature from the given wallet — either the
 * transaction envelope signature or a Soroban authorization entry signature.
 */
function transactionSignedBy(tx, wallet) {
  try {
    const hint = Keypair.fromPublicKey(wallet).signatureHint();
    for (const sig of tx.signatures || []) {
      const h = typeof sig.hint === 'function' ? sig.hint() : sig.hint?.value;
      if (h && Buffer.from(h).equals(Buffer.from(hint))) return true;
    }
    const pubBytes = StrKey.decodeEd25519PublicKey(wallet);
    for (const op of tx.operations || []) {
      for (const entry of op.auth || []) {
        try {
          const creds = typeof entry.credentials === 'function' ? entry.credentials() : entry.credentials;
          const typeName =
            typeof creds.switch === 'function' ? creds.switch().name : creds.type || creds.typeName;
          if (typeName === 'sorobanCredentialsSourceAccount' || typeName === 'sourceAccount') continue;
          const addr = typeof creds.address === 'function' ? creds.address() : creds.address;
          const sig = typeof addr?.signature === 'function' ? addr.signature() : addr?.signature;
          if (!sig) continue;
          const native = scValToNative(sig);
          if (deepContainsBytes(native, Buffer.from(pubBytes))) return true;
        } catch {
          // try next auth entry
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

function newDeadlineUnix(ext) {
  return BigInt(Math.floor(new Date(ext.new_deadline_at).getTime() / 1000));
}

async function finalizeExtension(ext, txHash) {
  const onchainId = ext.onchain_escrow_id;
  const expectedUnix = newDeadlineUnix(ext);
  const verification = await verifyContractInvocation(txHash, {
    method: 'extend_deadline',
    expectedArgs: [BigInt(onchainId), Number(ext.milestone_index - 1), expectedUnix],
  });

  const onchainMilestone = await getContractMilestoneState(onchainId, ext.milestone_index - 1);
  if (BigInt(onchainMilestone.state?.deadline ?? 0) !== expectedUnix) {
    throw new AppError(400, 'On-chain milestone deadline does not match the agreed extension');
  }

  const updated = await withTransaction(async (client) => {
    const up = await client.query(
      `UPDATE deadline_extensions
       SET status = 'EXECUTED', onchain_tx_hash = $1, updated_at = NOW()
       WHERE id = $2 AND status <> 'EXECUTED'
       RETURNING *`,
      [txHash, ext.id]
    );
    if (!up.rows.length) {
      const existing = await client.query('SELECT * FROM deadline_extensions WHERE id = $1', [ext.id]);
      return existing.rows[0];
    }
    await client.query(
      `UPDATE milestones
       SET due_at = $1, updated_at = NOW()
       WHERE id = $2`,
      [ext.new_deadline_at, ext.milestone_id]
    );

    let clientUserId = ext.client_id;
    if (!clientUserId && ext.client_wallet_address) {
      const cRes = await client.query('SELECT id FROM users WHERE wallet_address = $1', [
        ext.client_wallet_address,
      ]);
      clientUserId = cRes.rows[0]?.id || null;
    }
    for (const uid of [ext.freelancer_id, clientUserId]) {
      if (!uid) continue;
      await createNotification(
        {
          userId: uid,
          projectId: ext.project_id,
          type: 'DEADLINE_EXTENDED',
          title: 'Deadline extension executed on-chain',
          body: `${ext.project_title}: "${ext.milestone_title}" deadline is now ${new Date(
            ext.new_deadline_at
          ).toUTCString()}. Tx ${txHash.slice(0, 12)}…`,
        },
        client
      );
    }
    return up.rows[0];
  });

  return { extension: updated, verification, txHash };
}

/**
 * Propose a deadline extension. Only the employer or freelancer can propose;
 * neither party can change the deadline unilaterally.
 */
router.post(
  '/milestones/:id/extensions',
  requireAuth,
  validateBody(
    z.object({
      newDeadlineAt: z.string().datetime(),
      reason: z.string().trim().min(5).max(2000),
    })
  ),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `SELECT m.*, p.title AS project_title, p.freelancer_id, p.client_id, p.client_wallet_address,
                e.status AS escrow_status, e.onchain_escrow_id
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         LEFT JOIN escrows e ON e.project_id = p.id
         WHERE m.id = $1`,
        [req.params.id]
      );
      if (!rows.length) throw new AppError(404, 'Milestone not found');
      const m = rows[0];
      const isClient =
        m.client_id === req.user.id || m.client_wallet_address === req.user.wallet_address;
      const isFreelancer = m.freelancer_id === req.user.id;
      if (!isClient && !isFreelancer) {
        throw new AppError(403, 'Only the employer or freelancer can propose a deadline extension');
      }
      if (!m.onchain_escrow_id) {
        throw new AppError(409, 'Escrow must exist on-chain before extending the deadline');
      }
      if (!['FUNDED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.escrow_status)) {
        throw new AppError(409, 'Deadline extensions require a funded escrow');
      }
      if (!['LOCKED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status)) {
        throw new AppError(409, `Cannot extend deadline while milestone is ${m.status}`);
      }

      const newDeadlineAt = new Date(req.validatedBody.newDeadlineAt);
      if (Number.isNaN(newDeadlineAt.getTime())) {
        throw new AppError(400, 'newDeadlineAt is not a valid date');
      }
      if (newDeadlineAt.getTime() <= new Date(m.due_at).getTime()) {
        throw new AppError(400, 'New deadline must be later than the current deadline');
      }
      if (newDeadlineAt.getTime() <= Date.now()) {
        throw new AppError(400, 'New deadline must be in the future');
      }

      const existing = await query(
        `SELECT id FROM deadline_extensions
         WHERE milestone_id = $1 AND status IN ('PENDING','AGREED')`,
        [m.id]
      );
      if (existing.rows.length) {
        throw new AppError(409, 'An open deadline extension request already exists for this milestone');
      }

      const extension = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO deadline_extensions (
            project_id, milestone_id, requested_by, old_deadline_at, new_deadline_at, reason,
            status, client_accepted_at, freelancer_accepted_at
          ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, $8)
          RETURNING *`,
          [
            m.project_id,
            m.id,
            req.user.id,
            m.due_at,
            newDeadlineAt.toISOString(),
            req.validatedBody.reason,
            isClient ? new Date().toISOString() : null,
            isFreelancer ? new Date().toISOString() : null,
          ]
        );

        let counterpartyId = isClient ? m.freelancer_id : m.client_id;
        if (!isClient && !counterpartyId && m.client_wallet_address) {
          const cRes = await client.query('SELECT id FROM users WHERE wallet_address = $1', [
            m.client_wallet_address,
          ]);
          counterpartyId = cRes.rows[0]?.id || null;
        }
        if (counterpartyId) {
          await createNotification(
            {
              userId: counterpartyId,
              projectId: m.project_id,
              type: 'DEADLINE_EXTENSION_REQUESTED',
              title: 'Deadline extension requested',
              body: `${m.project_title}: "${m.title}" requested extension to ${newDeadlineAt.toUTCString()} — ${req.validatedBody.reason.slice(0, 250)}. Both parties must agree.`,
            },
            client
          );
        }
        return ins.rows[0];
      });

      const ctx = await loadExtensionContext(extension.id);
      res.status(201).json({ extension: serializeExtension({ ...ctx, ...extension, ...ctx }, { includeXdr: false }) });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/extensions/:id', requireAuth, async (req, res, next) => {
  try {
    const ext = await loadExtensionContext(req.params.id);
    assertParty(ext, req.user);
    res.json({ extension: serializeExtension(ext, { includeXdr: true }) });
  } catch (err) {
    next(err);
  }
});

/**
 * The counterparty accepts or rejects the proposal. Acceptance by both wallets
 * moves the request to AGREED; on-chain execution still requires both signatures.
 */
router.post(
  '/extensions/:id/respond',
  requireAuth,
  validateBody(z.object({ accept: z.boolean() })),
  async (req, res, next) => {
    try {
      const ext = await loadExtensionContext(req.params.id);
      const role = assertParty(ext, req.user);
      if (role === 'both') {
        throw new AppError(400, 'Employer and freelancer wallets must be different to agree mutually');
      }
      if (ext.status !== 'PENDING') {
        throw new AppError(409, `Extension request is already ${ext.status}`);
      }
      if (ext.requested_by === req.user.id) {
        throw new AppError(403, 'The requesting party cannot respond to their own extension request');
      }

      const { accept } = req.validatedBody;
      const updated = await withTransaction(async (client) => {
        if (!accept) {
          const up = await client.query(
            `UPDATE deadline_extensions
             SET status = 'REJECTED', updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [ext.id]
          );
          await createNotification(
            {
              userId: ext.requested_by,
              projectId: ext.project_id,
              type: 'DEADLINE_EXTENSION_REJECTED',
              title: 'Deadline extension rejected',
              body: `${ext.project_title}: "${ext.milestone_title}" extension was rejected.`,
            },
            client
          );
          return up.rows[0];
        }

        const col = role === 'client' ? 'client_accepted_at' : 'freelancer_accepted_at';
        const step = await client.query(
          `UPDATE deadline_extensions
           SET ${col} = COALESCE(${col}, NOW()), updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [ext.id]
        );
        let curr = step.rows[0];
        if (curr.client_accepted_at && curr.freelancer_accepted_at) {
          const agreed = await client.query(
            `UPDATE deadline_extensions
             SET status = 'AGREED', updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [ext.id]
          );
          curr = agreed.rows[0];
          let clientUserId = ext.client_id;
          if (!clientUserId && ext.client_wallet_address) {
            const cRes = await client.query('SELECT id FROM users WHERE wallet_address = $1', [
              ext.client_wallet_address,
            ]);
            clientUserId = cRes.rows[0]?.id || null;
          }
          for (const uid of [ext.freelancer_id, clientUserId]) {
            if (!uid) continue;
            await createNotification(
              {
                userId: uid,
                projectId: ext.project_id,
                type: 'DEADLINE_EXTENSION_AGREED',
                title: 'Both parties agreed to extend the deadline',
                body: `${ext.project_title}: both wallets must now sign the on-chain extend_deadline transaction before the deadline changes.`,
              },
              client
            );
          }
        }
        return curr;
      });

      const ctx = await loadExtensionContext(updated.id);
      res.json({ extension: serializeExtension(ctx, { includeXdr: false }) });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/extensions/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const ext = await loadExtensionContext(req.params.id);
    assertParty(ext, req.user);
    if (ext.status !== 'PENDING') {
      throw new AppError(409, 'Only a pending extension request can be cancelled');
    }
    if (ext.requested_by !== req.user.id) {
      throw new AppError(403, 'Only the requester can cancel this extension request');
    }
    const up = await query(
      `UPDATE deadline_extensions SET status = 'CANCELLED', updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [ext.id]
    );
    res.json({ extension: serializeExtension({ ...ext, ...up.rows[0] }) });
  } catch (err) {
    next(err);
  }
});

/**
 * Prepare (or return) the unsigned/partially-signed Soroban extend_deadline
 * transaction. Both wallets sign the exact same XDR sequentially.
 */
router.post('/extensions/:id/prepare', requireAuth, async (req, res, next) => {
  try {
    const ext = await loadExtensionContext(req.params.id);
    assertParty(ext, req.user);
    if (ext.status !== 'AGREED') {
      throw new AppError(409, 'Both parties must agree before preparing the on-chain extension');
    }
    if (!['FUNDED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(ext.escrow_status)) {
      throw new AppError(409, 'Escrow is not in a state that allows deadline extension');
    }
    if (!ext.onchain_escrow_id) throw new AppError(409, 'Escrow has no on-chain id');
    if (!config.stellar.escrowContractId) {
      throw new AppError(503, 'STELLAR_ESCROW_CONTRACT_ID is not configured');
    }
    const newUnix = newDeadlineUnix(ext);
    if (BigInt(Math.floor(Date.now() / 1000)) >= newUnix) {
      throw new AppError(400, 'The proposed deadline has already passed; create a new extension proposal');
    }

    if (ext.signed_xdr) {
      let validUntilLedgerSeq = null;
      try {
        validUntilLedgerSeq = (await getLatestLedgerSequence()) + 1000;
      } catch {
        // optional hint; signer can still determine expiry itself
      }
      return res.json({
        extension: serializeExtension(ext, { includeXdr: true }),
        xdr: ext.signed_xdr,
        networkPassphrase: config.stellar.networkPassphrase,
        contractId: config.stellar.escrowContractId,
        method: 'extend_deadline',
        sourceWallet: String(ext.client_wallet_address || '').toUpperCase(),
        signingOrder: [
          String(ext.freelancer_wallet).toUpperCase(),
          String(ext.client_wallet_address || '').toUpperCase(),
        ],
        ...(validUntilLedgerSeq ? { validUntilLedgerSeq } : {}),
      });
    }

    // Always build the transaction with the employer as source account so the
    // signing order is deterministic: freelancer signs the Soroban auth entry
    // first, then the employer adds the final envelope signature.
    const clientWallet = String(ext.client_wallet_address || '').toUpperCase();
    if (!clientWallet) throw new AppError(409, 'Project employer wallet is missing');
    const prepared = await prepareContractInvocationXdr({
      sourcePublicKey: clientWallet,
      method: 'extend_deadline',
      args: [
        scVal.u64(ext.onchain_escrow_id),
        scVal.u32(ext.milestone_index - 1),
        scVal.u64(newUnix),
      ],
    });

    // Persist once so the second wallet signs the exact same transaction.
    const stored = await query(
      `UPDATE deadline_extensions
       SET signed_xdr = $1, signed_by_wallets = '[]'::jsonb, updated_at = NOW()
       WHERE id = $2 AND signed_xdr IS NULL
       RETURNING *`,
      [prepared.xdr, ext.id]
    );
    let latest = ext;
    if (!stored.rows.length) {
      const refetch = await loadExtensionContext(ext.id);
      latest = refetch;
      if (!latest.signed_xdr) throw new AppError(409, 'Could not persist prepared transaction; retry');
    } else {
      latest = { ...ext, ...stored.rows[0] };
    }

    let validUntilLedgerSeq = null;
    try {
      validUntilLedgerSeq = (await getLatestLedgerSequence()) + 1000;
    } catch {
      // signer can still fetch the latest ledger itself
    }
    res.json({
      extension: serializeExtension(latest, { includeXdr: true }),
      xdr: latest.signed_xdr,
      networkPassphrase: config.stellar.networkPassphrase,
      contractId: config.stellar.escrowContractId,
      method: 'extend_deadline',
      sourceWallet: clientWallet,
      signingOrder: [
        String(ext.freelancer_wallet).toUpperCase(),
        clientWallet,
      ],
      ...(validUntilLedgerSeq ? { validUntilLedgerSeq } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Submit one party's signature for the agreed transaction. Once both wallets
 * have signed, the backend relays it to Stellar Testnet, verifies the confirmed
 * contract invocation + on-chain deadline, and only then updates PostgreSQL.
 */
router.post(
  '/extensions/:id/sign',
  requireAuth,
  validateBody(z.object({ signedXdr: z.string().min(50) })),
  async (req, res, next) => {
    try {
      const ext = await loadExtensionContext(req.params.id);
      assertParty(ext, req.user);
      if (ext.status !== 'AGREED') {
        throw new AppError(409, `Extension must be AGREED before signing (current: ${ext.status})`);
      }
      if (!ext.signed_xdr) {
        throw new AppError(409, 'Call /prepare first to create the transaction to sign');
      }
      if (!config.stellar.escrowContractId) {
        throw new AppError(503, 'STELLAR_ESCROW_CONTRACT_ID is not configured');
      }

      let parsed;
      try {
        parsed = TransactionBuilder.fromXDR(
          req.validatedBody.signedXdr,
          config.stellar.networkPassphrase
        );
      } catch (err) {
        throw new AppError(400, `Signed transaction XDR is invalid: ${err.message}`);
      }
      const invocation = extractContractInvocation(parsed);
      const expectedUnix = newDeadlineUnix(ext);
      if (
        !invocation ||
        invocation.contractId !== config.stellar.escrowContractId ||
        invocation.method !== 'extend_deadline' ||
        String(invocation.args[0]) !== String(ext.onchain_escrow_id) ||
        Number(invocation.args[1]) !== Number(ext.milestone_index - 1) ||
        String(invocation.args[2]) !== expectedUnix.toString()
      ) {
        throw new AppError(400, 'Transaction is not the agreed extend_deadline invocation');
      }

      const clientWallet = String(ext.client_wallet_address || '').toUpperCase();
      const freelancerWallet = String(ext.freelancer_wallet || '').toUpperCase();
      if (parsed.source !== clientWallet) {
        throw new AppError(400, 'Extension transaction source must be the employer wallet');
      }

      const wallet = req.user.wallet_address;
      const signedBy = Array.isArray(ext.signed_by_wallets) ? [...ext.signed_by_wallets] : [];
      const isSource = wallet === clientWallet;

      // Auth-entry signatures change the transaction hash, so the non-source
      // freelancer must sign first and the source employer signs the final envelope last.
      if (isSource && !signedBy.includes(freelancerWallet)) {
        throw new AppError(
          409,
          'The freelancer must sign the Soroban authorization entry first; then the employer signs the final transaction.'
        );
      }
      if (!isSource && signedBy.includes(clientWallet)) {
        throw new AppError(409, 'The employer has already signed the final transaction');
      }

      if (!transactionSignedBy(parsed, wallet)) {
        throw new AppError(400, 'Signed transaction does not contain a signature from your wallet');
      }

      if (signedBy.includes(wallet)) {
        throw new AppError(409, 'Your wallet has already signed this extension transaction');
      }
      signedBy.push(wallet);

      const requiredWallets = [freelancerWallet, clientWallet];
      const allSigned = requiredWallets.every((w) => signedBy.includes(w));

      const saved = await query(
        `UPDATE deadline_extensions
         SET signed_xdr = $1, signed_by_wallets = $2::jsonb, updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [req.validatedBody.signedXdr, JSON.stringify(signedBy), ext.id]
      );

      if (!allSigned) {
        const needsFrom = requiredWallets.find((w) => !signedBy.includes(w)) || null;
        return res.json({
          executed: false,
          signedByWallets: signedBy,
          needsSignatureFrom: needsFrom,
          extension: serializeExtension({ ...ext, ...saved.rows[0] }, { includeXdr: false }),
        });
      }

      let submitted;
      try {
        submitted = await submitSignedTransaction(req.validatedBody.signedXdr);
      } catch (err) {
        // Allow both parties to sign a fresh transaction if submission fails.
        await query(
          `UPDATE deadline_extensions
           SET signed_xdr = NULL, signed_by_wallets = '[]'::jsonb, updated_at = NOW()
           WHERE id = $1 AND status = 'AGREED'`,
          [ext.id]
        );
        throw err;
      }

      if (submitted.status !== 'SUCCESS') {
        return res.status(202).json({
          executed: false,
          pending: true,
          txHash: submitted.txHash,
          signedByWallets: signedBy,
          message:
            'Both signatures collected and transaction submitted; awaiting ledger confirmation. Confirm once confirmed.',
          extension: serializeExtension({ ...ext, ...saved.rows[0] }, { includeXdr: false }),
        });
      }

      const finalized = await finalizeExtension(ext, submitted.txHash);
      res.json({
        executed: true,
        txHash: submitted.txHash,
        signedByWallets: signedBy,
        extension: serializeExtension({ ...ext, ...finalized.extension }, { includeXdr: false }),
        verification: finalized.verification,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/extensions/:id/confirm',
  requireAuth,
  validateBody(z.object({ txHash: z.string().length(64) })),
  async (req, res, next) => {
    try {
      const ext = await loadExtensionContext(req.params.id);
      assertParty(ext, req.user);
      if (ext.status === 'EXECUTED') {
        return res.json({ executed: true, txHash: ext.onchain_tx_hash, extension: serializeExtension(ext) });
      }
      if (ext.status !== 'AGREED') {
        throw new AppError(409, 'Extension is not awaiting confirmation');
      }
      const finalized = await finalizeExtension(ext, req.validatedBody.txHash);
      res.json({
        executed: true,
        txHash: req.validatedBody.txHash,
        extension: serializeExtension({ ...ext, ...finalized.extension }),
        verification: finalized.verification,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
