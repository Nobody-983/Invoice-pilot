/**
 * Focused Stellar Testnet verification for the employer-job + mutual
 * deadline-extension flow (two-party Soroban authorization).
 *
 * Creates two ephemeral Testnet wallets, posts an employer-funded XLM job,
 * accepts it, agrees a deadline extension, collects both wallet signatures
 * sequentially, and verifies the on-chain deadline + PostgreSQL state.
 */
import http from 'node:http';
import { Keypair, Networks, Horizon, TransactionBuilder, Address, authorizeEntry } from '@stellar/stellar-sdk';
import { createApp } from '../src/app.js';
import { config } from '../src/config/env.js';

const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const units = (amount) => {
  const [whole, frac = ''] = String(amount).split('.');
  return (BigInt(whole || '0') * 10_000_000n + BigInt((frac + '0000000').slice(0, 7))).toString();
};

let baseUrl;
let server;

async function reqJson(method, path, body = null, token = null, headers = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function expect(res, status, label) {
  if (res.status !== status) {
    throw new Error(`${label}: expected ${status}, got ${res.status} ${JSON.stringify(res.data)}`);
  }
  return res.data;
}

async function fundViaFriendbot(publicKey) {
  try {
    await horizon.loadAccount(publicKey);
    return;
  } catch {}
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`https://friendbot.stellar.org/?addr=${publicKey}`);
      if (!res.ok) {
        const text = await res.text();
        if (!/already|exist/i.test(text)) throw new Error(`Friendbot ${res.status}: ${text.slice(0, 200)}`);
      }
      break;
    } catch (err) {
      if (attempt === 3) throw err;
      await sleep(1500);
    }
  }
  for (let i = 0; i < 30; i++) {
    try {
      await horizon.loadAccount(publicKey);
      return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error(`Account ${publicKey} not visible after friendbot funding`);
}

async function authenticate(keypair, role) {
  const ch = expect(await reqJson('POST', '/api/auth/challenge', { walletAddress: keypair.publicKey() }), 200, 'challenge');
  const tx = TransactionBuilder.fromXDR(ch.challenge, Networks.TESTNET);
  tx.sign(keypair);
  const verified = expect(
    await reqJson('POST', '/api/auth/verify', {
      walletAddress: keypair.publicKey(),
      signedChallenge: tx.toXDR(),
      networkPassphrase: Networks.TESTNET,
    }),
    200,
    'verify'
  );
  if (role && verified.user.role !== role) {
    expect(await reqJson('PATCH', '/api/auth/profile', { role }, verified.token), 200, 'role update');
  }
  return verified.token;
}

async function submitAndConfirm(xdr, keypair, token) {
  const tx = TransactionBuilder.fromXDR(xdr, config.stellar.networkPassphrase);
  tx.sign(keypair);
  const submitted = expect(
    await reqJson('POST', '/api/stellar/submit', { signedXdr: tx.toXDR() }, token),
    202,
    'submit'
  );
  for (let i = 0; i < 30; i++) {
    const verified = await reqJson('GET', `/api/stellar/tx/${submitted.txHash}`, null, token);
    if (verified.status === 200 && verified.data.verified) return submitted.txHash;
    await sleep(1500);
  }
  throw new Error(`Transaction ${submitted.txHash} did not confirm`);
}

async function latestLedger() {
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(config.stellar.rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestLedger' }),
      });
      const data = await res.json();
      return Number(data.result.sequence) + 1000;
    } catch (err) {
      lastErr = err;
      await sleep(1500);
    }
  }
  throw lastErr;
}

/**
 * Sign a Soroban transaction with one wallet, including matching address
 * authorization entries (mirrors the frontend dev signer).
 */
async function signSorobanWithWallet(xdr, keypair, validUntilLedgerSeq) {
  const tx = TransactionBuilder.fromXDR(xdr, config.stellar.networkPassphrase);
  const env = tx.toEnvelope();
  const rawTx = env.v1().tx();
  const rawOps = rawTx.operations();
  let authChanged = false;
  for (const rawOp of rawOps) {
    if (rawOp.body().switch().name !== 'invokeHostFunction') continue;
    const ihf = rawOp.body().invokeHostFunctionOp();
    const entries = ihf.auth();
    if (!entries.length) continue;
    const newAuth = [];
    for (const entry of entries) {
      try {
        const creds = entry.credentials();
        const typeName = creds.switch().name;
        if (typeName === 'sorobanCredentialsAddress') {
          const addr = creds.address();
          const addrStr = Address.fromScAddress(addr.address()).toString();
          if (addrStr === keypair.publicKey()) {
            newAuth.push(await authorizeEntry(entry, keypair, validUntilLedgerSeq, config.stellar.networkPassphrase));
            authChanged = true;
            continue;
          }
        }
      } catch {
        // leave unchanged
      }
      newAuth.push(entry);
    }
    if (authChanged) ihf.auth(newAuth);
  }
  const workingXdr = authChanged ? env.toXDR('base64') : xdr;
  const tx2 = TransactionBuilder.fromXDR(workingXdr, config.stellar.networkPassphrase);
  // Non-source Soroban signers only sign their auth entry; adding an envelope
  // signature from a non-source account is rejected as txBadAuthExtra.
  if (tx2.source === keypair.publicKey()) {
    tx2.sign(keypair);
  }
  return tx2.toXDR();
}

async function main() {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  console.log('Extension flow: creating and funding Testnet wallets...');
  const employerKp = Keypair.random();
  const freelancerKp = Keypair.random();
  await Promise.all([fundViaFriendbot(employerKp.publicKey()), fundViaFriendbot(freelancerKp.publicKey())]);
  const employerToken = await authenticate(employerKp, 'client');
  const freelancerToken = await authenticate(freelancerKp);

  const dueAt = new Date(Date.now() + 5 * 86400000).toISOString();
  const newDeadlineAt = new Date(Date.now() + 12 * 86400000).toISOString();
  const amount = units('0.1');

  const created = expect(
    await reqJson(
      'POST',
      '/api/jobs',
      {
        title: `E2E Extension Job ${Date.now()}`,
        description: 'Verifies employer-funded job + two-party deadline extension.',
        freelancerWalletAddress: freelancerKp.publicKey(),
        clientName: 'E2E Extension Employer',
        assetCode: 'XLM',
        deadlineAt: newDeadlineAt,
        terms: {
          revisionAllowance: 1,
          reviewPeriodHours: 24,
          gracePeriodHours: 24,
          refundRule: 'Unsubmitted milestones refundable after deadline + grace.',
          disputeCondition: 'Resolver mediation for disputes.',
          handoverRequirement: 'Repo handover after final approval.',
        },
        milestones: [
          {
            title: 'Extension milestone',
            acceptanceCriteria: 'Deadline extension verified on-chain.',
            amountUnits: amount,
            dueAt,
          },
        ],
      },
      employerToken
    ),
    201,
    'create employer job'
  );
  const job = created.job;
  const milestoneId = job.milestones[0].id;

  const escrow = expect(
    await reqJson('POST', `/api/projects/${job.id}/escrow`, {}, employerToken),
    201,
    'create escrow record'
  ).escrow;

  const prepCreate = expect(
    await reqJson('POST', `/api/escrows/${escrow.id}/prepare-create`, {}, employerToken),
    200,
    'prepare create_escrow'
  );
  if (!prepCreate.alreadyCreated) {
    await submitAndConfirm(prepCreate.xdr, employerKp, employerToken);
  }
  const prepFund = expect(
    await reqJson('POST', `/api/escrows/${escrow.id}/prepare-fund`, {}, employerToken),
    200,
    'prepare fund_escrow'
  );
  const fundTxHash = await submitAndConfirm(prepFund.xdr, employerKp, employerToken);
  expect(
    await reqJson(
      'POST',
      `/api/escrows/${escrow.id}/fund`,
      {
        txHash: fundTxHash,
        clientPublicKey: employerKp.publicKey(),
        onchainEscrowId: prepFund.onchainEscrowId,
        contractId: prepFund.contractId,
      },
      employerToken,
      { 'Idempotency-Key': `ext-fund-${escrow.id}` }
    ),
    200,
    'confirm fund'
  );

  const available = expect(await reqJson('GET', '/api/jobs/available', null, freelancerToken), 200, 'available jobs');
  if (!available.jobs.some((j) => j.id === job.id)) {
    throw new Error('Funded job not listed as available');
  }
  expect(await reqJson('POST', `/api/jobs/${job.id}/accept`, {}, freelancerToken), 200, 'accept funded job');

  const proposal = expect(
    await reqJson(
      'POST',
      `/api/milestones/${milestoneId}/extensions`,
      { newDeadlineAt, reason: 'Both parties agreed to extend delivery by one week.' },
      employerToken
    ),
    201,
    'propose extension'
  ).extension;
  const extId = proposal.id;

  expect(
    await reqJson('POST', `/api/extensions/${extId}/respond`, { accept: true }, freelancerToken),
    200,
    'freelancer accepts extension'
  );

  const prepared = expect(
    await reqJson('POST', `/api/extensions/${extId}/prepare`, {}, employerToken),
    200,
    'prepare extend_deadline'
  );
  const validUntil = await latestLedger();

  // Party 1 (freelancer, non-source) signs the Soroban authorization entry first.
  const freelancerSigned = await signSorobanWithWallet(prepared.xdr, freelancerKp, validUntil);
  const first = expect(
    await reqJson('POST', `/api/extensions/${extId}/sign`, { signedXdr: freelancerSigned }, freelancerToken),
    200,
    'sign extension freelancer'
  );
  if (first.executed) throw new Error('Extension executed before employer signature');
  if (!first.needsSignatureFrom || first.needsSignatureFrom !== employerKp.publicKey()) {
    throw new Error(`Unexpected next signer: ${JSON.stringify(first.needsSignatureFrom)}`);
  }

  // Party 2 (employer, source account) signs the final envelope; backend relays + verifies.
  const current = expect(await reqJson('GET', `/api/extensions/${extId}`, null, employerToken), 200, 'get extension');
  const employerSigned = await signSorobanWithWallet(current.extension.signedXdr, employerKp, validUntil);
  const second = expect(
    await reqJson('POST', `/api/extensions/${extId}/sign`, { signedXdr: employerSigned }, employerToken),
    200,
    'sign extension employer'
  );
  if (!second.executed) {
    throw new Error(`Extension did not execute after both signatures: ${JSON.stringify(second)}`);
  }

  const projectRes = expect(await reqJson('GET', `/api/projects/${job.id}`, null, employerToken), 200, 'get project');
  const ms = projectRes.project.milestones.find((m) => m.id === milestoneId);
  if (new Date(ms.due_at).toISOString() !== new Date(newDeadlineAt).toISOString()) {
    throw new Error(`DB deadline mismatch: ${ms.due_at} vs ${newDeadlineAt}`);
  }
  const extAfter = expect(await reqJson('GET', `/api/extensions/${extId}`, null, employerToken), 200, 'get extension final');
  if (extAfter.extension.status !== 'EXECUTED' || !extAfter.extension.onchain_tx_hash) {
    throw new Error('Extension not marked EXECUTED with tx hash');
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        jobId: job.id,
        onchainEscrowId: prepFund.onchainEscrowId,
        fundTxHash,
        extensionTxHash: second.txHash,
        oldDeadlineAt: dueAt,
        newDeadlineAt,
        extensionStatus: extAfter.extension.status,
      },
      null,
      2
    )
  );
}

try {
  await main();
} catch (err) {
  console.error('EXTENSION E2E FAILED:', err.message);
  if (err.stack) console.error(err.stack);
  process.exitCode = 1;
} finally {
  if (server) await new Promise((r) => server.close(r));
}
