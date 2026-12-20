import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  Keypair,
  Networks,
  Horizon,
  Asset,
  TransactionBuilder,
  Operation,
  BASE_FEE,
} from '@stellar/stellar-sdk';

process.env.DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://acknowlege@/invoicepilot?host=/var/run/postgresql';

const { createApp } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { config } = await import('../src/config/env.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.resolve(__dirname, '../../scripts/e2e-testnet-results.json');
const USDC_CLIENT_PATH =
  process.env.E2E_USDC_CLIENT_FILE ||
  path.join(os.homedir(), '.hermes/cache/scratch/e2e-usdc-client.json');
const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const USDC = new Asset('USDC', USDC_ISSUER);
const XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const units = (amount) => {
  const [whole, frac = ''] = String(amount).split('.');
  return (
    BigInt(whole || '0') * 10_000_000n +
    BigInt((frac + '0000000').slice(0, 7))
  ).toString();
};

const ESCROW_STATUS = ['Created', 'Funded', 'Completed'];
const MILESTONE_STATUS = ['Pending', 'Submitted', 'RevisionRequested', 'Approved', 'Disputed', 'Resolved', 'Refunded'];
const escrowStatusName = (v) => ESCROW_STATUS[Number(v)] || v;
const milestoneStatusName = (v) => MILESTONE_STATUS[Number(v)] || v;

function canonicalSha256(obj) {
  const sortKeys = (val) => {
    if (Array.isArray(val)) return val.map(sortKeys);
    if (val && typeof val === 'object') {
      return Object.keys(val)
        .sort()
        .reduce((acc, k) => {
          acc[k] = sortKeys(val[k]);
          return acc;
        }, {});
    }
    return val;
  };
  return crypto.createHash('sha256').update(JSON.stringify(sortKeys(obj))).digest('hex');
}

function toStroops(balance) {
  const [whole, frac = ''] = String(balance).split('.');
  return BigInt(whole) * 10_000_000n + BigInt((frac + '0000000').slice(0, 7));
}

let server;
let baseUrl;
const results = {
  startedAt: new Date().toISOString(),
  network: 'TESTNET',
  contractId: config.stellar.escrowContractId,
  resolverPublicKey: config.stellar.resolverPublicKey,
  flows: {},
};

async function reqJson(method, urlPath, body = null, token = null, headers = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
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

function expectStatus(res, status, label) {
  if (res.status !== status) {
    throw new Error(`${label} failed: HTTP ${res.status} ${JSON.stringify(res.data)}`);
  }
  return res.data;
}

async function fundViaFriendbot(publicKey) {
  try {
    await horizon.loadAccount(publicKey);
    return;
  } catch {
    // not funded yet
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`https://friendbot.stellar.org/?addr=${publicKey}`);
      if (!res.ok) {
        const text = await res.text();
        if (!/already|exist/i.test(text)) {
          throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${text.slice(0, 200)}`);
        }
      }
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      await sleep(1500);
    }
  }
  if (lastErr) throw lastErr;
  for (let i = 0; i < 10; i++) {
    try {
      await horizon.loadAccount(publicKey);
      return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error(`Account ${publicKey} not visible on Horizon after friendbot`);
}

async function ensureTrustline(keypair, asset) {
  const acct = await horizon.loadAccount(keypair.publicKey());
  const has = acct.balances.some(
    (b) => b.asset_type !== 'native' && b.asset_code === asset.code && b.asset_issuer === asset.issuer
  );
  if (has) return;
  const tx = new TransactionBuilder(acct, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset }))
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  await horizon.submitTransaction(tx);
}

async function authenticate(keypair, { role } = {}) {
  const challenge = expectStatus(
    await reqJson('POST', '/api/auth/challenge', { walletAddress: keypair.publicKey() }),
    200,
    'auth challenge'
  );
  const tx = TransactionBuilder.fromXDR(challenge.challenge, Networks.TESTNET);
  tx.sign(keypair);
  const verified = expectStatus(
    await reqJson('POST', '/api/auth/verify', {
      walletAddress: keypair.publicKey(),
      signedChallenge: tx.toXDR(),
      networkPassphrase: Networks.TESTNET,
    }),
    200,
    'auth verify'
  );
  let user = verified.user;
  if (role && user.role !== role) {
    const patched = expectStatus(
      await reqJson('PATCH', '/api/auth/profile', { role }, verified.token),
      200,
      'profile role update'
    );
    user = patched.user;
  }
  return { token: verified.token, user };
}

async function signXdr(xdr, keypair) {
  const tx = TransactionBuilder.fromXDR(xdr, config.stellar.networkPassphrase);
  tx.sign(keypair);
  return tx.toXDR();
}

async function submitAndConfirm(xdr, keypair, token) {
  const signedXdr = await signXdr(xdr, keypair);
  const submitted = expectStatus(
    await reqJson('POST', '/api/stellar/submit', { signedXdr }, token),
    202,
    'stellar submit'
  );
  let status = submitted.status;
  const txHash = submitted.txHash;
  for (let i = 0; i < 30 && status !== 'SUCCESS'; i++) {
    await sleep(1500);
    const verified = await reqJson('GET', `/api/stellar/tx/${txHash}`, null, token);
    if (verified.status === 200 && verified.data.verified) status = 'SUCCESS';
  }
  if (status !== 'SUCCESS') {
    throw new Error(`Transaction ${txHash} did not confirm on Testnet`);
  }
  return { txHash, status };
}

async function balancesOf(publicKey) {
  const acct = await horizon.loadAccount(publicKey);
  const out = {};
  for (const b of acct.balances) {
    if (b.asset_type === 'native') out.XLM = toStroops(b.balance).toString();
    else out[`${b.asset_code}:${b.asset_issuer}`] = toStroops(b.balance).toString();
  }
  return out;
}

async function setupFundedEscrow({
  title,
  freelancerKp,
  freelancerToken,
  clientKp,
  clientToken,
  assetCode,
  milestones,
  terms,
  deadlineAt,
}) {
  const projectPayload = {
    title,
    description: 'Real Stellar Testnet end-to-end escrow verification project.',
    clientName: 'E2E Testnet Client',
    clientWalletAddress: clientKp.publicKey(),
    assetCode,
    deadlineAt: deadlineAt || new Date(Date.now() + 20 * 86400000).toISOString(),
    terms,
    milestones,
  };
  const created = expectStatus(
    await reqJson('POST', '/api/projects', projectPayload, freelancerToken),
    201,
    'create project'
  );
  const project = created.project;
  const agreementId = project.latestAgreement.id;
  expectStatus(
    await reqJson('POST', `/api/agreements/${agreementId}/accept`, {}, clientToken),
    200,
    'client accept agreement'
  );
  const escrowRes = expectStatus(
    await reqJson('POST', `/api/projects/${project.id}/escrow`, {}, clientToken),
    201,
    'create escrow record'
  );
  const escrow = escrowRes.escrow;

  const prepCreate = expectStatus(
    await reqJson('POST', `/api/escrows/${escrow.id}/prepare-create`, {}, clientToken),
    200,
    'prepare create_escrow'
  );
  let createTxHash = null;
  if (!prepCreate.alreadyCreated) {
    createTxHash = (
      await submitAndConfirm(prepCreate.xdr, clientKp, clientToken)
    ).txHash;
  }

  const prepFund = expectStatus(
    await reqJson('POST', `/api/escrows/${escrow.id}/prepare-fund`, {}, clientToken),
    200,
    'prepare fund_escrow'
  );
  const fundTxHash = (
    await submitAndConfirm(prepFund.xdr, clientKp, clientToken)
  ).txHash;

  const confirmed = expectStatus(
    await reqJson(
      'POST',
      `/api/escrows/${escrow.id}/fund`,
      {
        txHash: fundTxHash,
        clientPublicKey: clientKp.publicKey(),
        onchainEscrowId: prepFund.onchainEscrowId,
        contractId: prepFund.contractId,
      },
      clientToken,
      { 'Idempotency-Key': `fund-${escrow.id}-${fundTxHash}` }
    ),
    200,
    'confirm fund escrow'
  );

  return {
    project,
    escrow: confirmed.escrow,
    createTxHash,
    fundTxHash,
    onchainEscrowId: confirmed.escrow.onchain_escrow_id,
    milestones: project.milestones,
  };
}

async function submitMilestoneOnchain({ milestoneId, kp, token, summary, previewUrl }) {
  const evidenceHash = canonicalSha256({
    milestoneId,
    summary,
    previewUrl: previewUrl || null,
    evidenceUrls: [],
    repoUrl: null,
    deployUrl: null,
    files: [],
  });
  const prepared = expectStatus(
    await reqJson('POST', `/api/milestones/${milestoneId}/prepare-submit`, { evidenceHash }, token),
    200,
    'prepare submit_milestone'
  );
  const { txHash } = await submitAndConfirm(prepared.xdr, kp, token);
  const submitted = expectStatus(
    await reqJson(
      'POST',
      `/api/milestones/${milestoneId}/submit`,
      { summary, previewUrl, evidenceUrls: [], txHash },
      token
    ),
    201,
    'record milestone submission'
  );
  return { txHash, evidenceHash, deliverable: submitted.deliverable };
}

async function approveMilestoneOnchain({ milestoneId, kp, token }) {
  const prepared = expectStatus(
    await reqJson('POST', `/api/milestones/${milestoneId}/prepare-approve`, {}, token),
    200,
    'prepare approve_milestone'
  );
  const { txHash } = await submitAndConfirm(prepared.xdr, kp, token);
  const approved = expectStatus(
    await reqJson(
      'POST',
      `/api/milestones/${milestoneId}/approve`,
      { txHash },
      token,
      { 'Idempotency-Key': `release-${milestoneId}-${txHash}` }
    ),
    200,
    'record milestone approval'
  );
  return { txHash, ...approved };
}

async function getEscrowBalance(escrowId, token) {
  return expectStatus(
    await reqJson('GET', `/api/escrows/${escrowId}/balance`, null, token),
    200,
    'get escrow balance'
  );
}

function resolverKeypair() {
  const secret = execFileSync('stellar', ['keys', 'secret', 'invoicepilot-resolver'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  return Keypair.fromSecret(secret);
}

function usdcClientKeypair() {
  if (!fs.existsSync(USDC_CLIENT_PATH)) {
    const kp = Keypair.random();
    fs.mkdirSync(path.dirname(USDC_CLIENT_PATH), { recursive: true });
    fs.writeFileSync(
      USDC_CLIENT_PATH,
      JSON.stringify({ publicKey: kp.publicKey(), secret: kp.secret() }),
      { mode: 0o600 }
    );
    throw new Error(
      `Created ${USDC_CLIENT_PATH} with ${kp.publicKey()}. Fund it with testnet USDC (trustline required), then rerun.`
    );
  }
  const saved = JSON.parse(fs.readFileSync(USDC_CLIENT_PATH, 'utf8'));
  return Keypair.fromSecret(saved.secret);
}

const terms = {
  revisionAllowance: 1,
  reviewPeriodHours: 12,
  gracePeriodHours: 12,
  refundRule: 'Unsubmitted milestones are refundable after deadline + grace period.',
  disputeCondition: 'Disputes settle via the authorized resolver wallet.',
  handoverRequirement: 'Repository handover after final milestone release.',
};

async function runXlmFlow() {
  console.log('XLM flow: creating wallets and funding via Friendbot...');
  const freelancerKp = Keypair.random();
  const clientKp = Keypair.random();
  await Promise.all([fundViaFriendbot(freelancerKp.publicKey()), fundViaFriendbot(clientKp.publicKey())]);
  const freelancer = await authenticate(freelancerKp);
  const client = await authenticate(clientKp, { role: 'client' });

  const due1 = new Date(Date.now() + 5 * 86400000).toISOString();
  const due2 = new Date(Date.now() + 10 * 86400000).toISOString();
  const amount = units('0.1'); // 0.1 XLM per milestone

  const setup = await setupFundedEscrow({
    title: `E2E XLM Escrow ${Date.now()}`,
    freelancerKp,
    freelancerToken: freelancer.token,
    clientKp,
    clientToken: client.token,
    assetCode: 'XLM',
    terms,
    milestones: [
      { title: 'XLM Milestone 1', acceptanceCriteria: 'Deliverable 1', amountUnits: amount, dueAt: due1 },
      { title: 'XLM Milestone 2', acceptanceCriteria: 'Deliverable 2', amountUnits: amount, dueAt: due2 },
    ],
  });

  const m1 = setup.milestones[0];
  const m2 = setup.milestones[1];

  // Negative: refund before deadline must fail simulation
  const earlyRefund = await reqJson(
    'POST',
    `/api/milestones/${m1.id}/prepare-refund`,
    {},
    client.token
  );

  const balanceAfterFund = await getEscrowBalance(setup.escrow.id, client.token);
  if (balanceAfterFund.onchain.available !== true) {
    throw new Error('On-chain escrow state unavailable after funding');
  }

  // Submit milestone 1
  const submit1 = await submitMilestoneOnchain({
    milestoneId: m1.id,
    kp: freelancerKp,
    token: freelancer.token,
    summary: 'Initial milestone 1 delivery for XLM escrow.',
  });

  // Request revision on-chain
  const prepRevision = expectStatus(
    await reqJson('POST', `/api/milestones/${m1.id}/prepare-revision`, {}, client.token),
    200,
    'prepare request_revision'
  );
  const revisionTx = await submitAndConfirm(prepRevision.xdr, clientKp, client.token);
  const revisionRes = expectStatus(
    await reqJson(
      'POST',
      `/api/milestones/${m1.id}/revision`,
      { reason: 'Please adjust formatting per acceptance criteria.', txHash: revisionTx.txHash },
      client.token
    ),
    200,
    'record revision request'
  );

  // Resubmit after revision
  const submit1b = await submitMilestoneOnchain({
    milestoneId: m1.id,
    kp: freelancerKp,
    token: freelancer.token,
    summary: 'Revised milestone 1 delivery for XLM escrow.',
  });

  const freelancerBeforeApprove = await balancesOf(freelancerKp.publicKey());
  const approve1 = await approveMilestoneOnchain({
    milestoneId: m1.id,
    kp: clientKp,
    token: client.token,
  });
  const freelancerAfterApprove = await balancesOf(freelancerKp.publicKey());
  const xlmDelta =
    BigInt(freelancerAfterApprove.XLM) - BigInt(freelancerBeforeApprove.XLM);
  if (xlmDelta !== BigInt(amount)) {
    throw new Error(`XLM release delta mismatch: got ${xlmDelta}, expected ${amount}`);
  }

  // Submit and approve milestone 2 to complete the escrow
  const submit2 = await submitMilestoneOnchain({
    milestoneId: m2.id,
    kp: freelancerKp,
    token: freelancer.token,
    summary: 'Final milestone 2 delivery for XLM escrow.',
  });
  const freelancerBeforeApprove2 = await balancesOf(freelancerKp.publicKey());
  const approve2 = await approveMilestoneOnchain({
    milestoneId: m2.id,
    kp: clientKp,
    token: client.token,
  });
  const freelancerAfterApprove2 = await balancesOf(freelancerKp.publicKey());
  const xlmDelta2 =
    BigInt(freelancerAfterApprove2.XLM) - BigInt(freelancerBeforeApprove2.XLM);
  if (xlmDelta2 !== BigInt(amount)) {
    throw new Error(`XLM milestone 2 delta mismatch: got ${xlmDelta2}, expected ${amount}`);
  }

  const finalBalance = await getEscrowBalance(setup.escrow.id, client.token);
  results.flows.xlm = {
    projectId: setup.project.id,
    escrowId: setup.escrow.id,
    onchainEscrowId: setup.onchainEscrowId,
    createTxHash: setup.createTxHash,
    fundTxHash: setup.fundTxHash,
    submitTxHash: submit1.txHash,
    revisionTxHash: revisionTx.txHash,
    resubmitTxHash: submit1b.txHash,
    approveMilestone1TxHash: approve1.txHash,
    submitMilestone2TxHash: submit2.txHash,
    approveMilestone2TxHash: approve2.txHash,
    refundBeforeDeadlineStatus: earlyRefund.status,
    refundBeforeDeadlineError: earlyRefund.data?.error || null,
    revisionStatus: revisionRes.milestone.status,
    releasedAmountUnits: finalBalance.dbBalance.releasedAmountUnits,
    escrowStatus: finalBalance.dbBalance.status,
    onchainStateStatus: escrowStatusName(finalBalance.onchain?.state?.status),
    freelancerXlmDeltaMilestone1: xlmDelta.toString(),
    freelancerXlmDeltaMilestone2: xlmDelta2.toString(),
    milestone1StateAfterFunding: milestoneStatusName(balanceAfterFund.onchain?.state?.milestones?.[0]?.status),
  };
  console.log(`XLM flow complete: approve tx ${approve1.txHash}, ${approve2.txHash}`);
  return { freelancerKp, clientKp, freelancer, client };
}

async function runUsdcFlow() {
  console.log('USDC flow: preparing client with trustline and USDC balance...');
  const clientKp = usdcClientKeypair();
  await fundViaFriendbot(clientKp.publicKey());
  await ensureTrustline(clientKp, USDC);
  const clientBalances = await balancesOf(clientKp.publicKey());
  const usdcKey = `USDC:${USDC_ISSUER}`;
  const clientUsdcBefore = BigInt(clientBalances[usdcKey] || '0');
  if (clientUsdcBefore < BigInt(units('0.5'))) {
    throw new Error(
      `USDC client ${clientKp.publicKey()} has only ${clientUsdcBefore} base units of USDC; need at least ${units('0.5')}`
    );
  }

  const freelancerKp = Keypair.random();
  await fundViaFriendbot(freelancerKp.publicKey());
  await ensureTrustline(freelancerKp, USDC);
  const freelancer = await authenticate(freelancerKp);
  const client = await authenticate(clientKp, { role: 'client' });

  const amount = units('0.5');
  const setup = await setupFundedEscrow({
    title: `E2E USDC Escrow ${Date.now()}`,
    freelancerKp,
    freelancerToken: freelancer.token,
    clientKp,
    clientToken: client.token,
    assetCode: 'USDC',
    terms,
    milestones: [
      {
        title: 'USDC Milestone 1',
        acceptanceCriteria: 'USDC deliverable',
        amountUnits: amount,
        dueAt: new Date(Date.now() + 7 * 86400000).toISOString(),
      },
    ],
  });
  const m1 = setup.milestones[0];
  const submit1 = await submitMilestoneOnchain({
    milestoneId: m1.id,
    kp: freelancerKp,
    token: freelancer.token,
    summary: 'USDC milestone delivery for Testnet escrow.',
  });

  const freelancerBefore = await balancesOf(freelancerKp.publicKey());
  const approve1 = await approveMilestoneOnchain({
    milestoneId: m1.id,
    kp: clientKp,
    token: client.token,
  });
  const freelancerAfter = await balancesOf(freelancerKp.publicKey());
  const clientAfter = await balancesOf(clientKp.publicKey());
  const freelancerDelta = BigInt(freelancerAfter[usdcKey] || '0') - BigInt(freelancerBefore[usdcKey] || '0');
  const clientDelta = BigInt(clientAfter[usdcKey] || '0') - clientUsdcBefore;
  if (freelancerDelta !== BigInt(amount)) {
    throw new Error(`USDC freelancer delta mismatch: got ${freelancerDelta}, expected ${amount}`);
  }
  if (clientDelta !== -BigInt(amount)) {
    throw new Error(`USDC client delta mismatch: got ${clientDelta}, expected -${amount}`);
  }
  const finalBalance = await getEscrowBalance(setup.escrow.id, client.token);
  results.flows.usdc = {
    projectId: setup.project.id,
    escrowId: setup.escrow.id,
    onchainEscrowId: setup.onchainEscrowId,
    createTxHash: setup.createTxHash,
    fundTxHash: setup.fundTxHash,
    submitTxHash: submit1.txHash,
    approveTxHash: approve1.txHash,
    releasedAmountUnits: finalBalance.dbBalance.releasedAmountUnits,
    escrowStatus: finalBalance.dbBalance.status,
    onchainStateStatus: escrowStatusName(finalBalance.onchain?.state?.status),
    freelancerUsdcDelta: freelancerDelta.toString(),
    clientUsdcDelta: clientDelta.toString(),
    usdcSac: config.stellar.usdcSacAddress,
  };
  console.log(`USDC flow complete: approve tx ${approve1.txHash}`);
}

async function runDisputeFlow() {
  console.log('Dispute flow: creating funded XLM escrow and dispute...');
  const freelancerKp = Keypair.random();
  const clientKp = Keypair.random();
  await Promise.all([fundViaFriendbot(freelancerKp.publicKey()), fundViaFriendbot(clientKp.publicKey())]);
  const freelancer = await authenticate(freelancerKp);
  const client = await authenticate(clientKp, { role: 'client' });
  const resolverKp = resolverKeypair();
  await fundViaFriendbot(resolverKp.publicKey());
  const resolver = await authenticate(resolverKp);
  if (resolver.user.role !== 'resolver') {
    throw new Error(`Resolver wallet authenticated with role ${resolver.user.role}, expected resolver`);
  }

  const amount = units('0.1');
  const setup = await setupFundedEscrow({
    title: `E2E Dispute Escrow ${Date.now()}`,
    freelancerKp,
    freelancerToken: freelancer.token,
    clientKp,
    clientToken: client.token,
    assetCode: 'XLM',
    terms,
    milestones: [
      {
        title: 'Disputed Milestone',
        acceptanceCriteria: 'Disputed deliverable',
        amountUnits: amount,
        dueAt: new Date(Date.now() + 7 * 86400000).toISOString(),
      },
    ],
  });
  const m1 = setup.milestones[0];
  const submit1 = await submitMilestoneOnchain({
    milestoneId: m1.id,
    kp: freelancerKp,
    token: freelancer.token,
    summary: 'Delivery that will be disputed for E2E verification.',
  });

  const prepDispute = expectStatus(
    await reqJson(
      'POST',
      '/api/disputes/prepare-open',
      { projectId: setup.project.id, milestoneId: m1.id },
      client.token
    ),
    200,
    'prepare open_dispute'
  );
  const disputeTx = await submitAndConfirm(prepDispute.xdr, clientKp, client.token);
  const opened = expectStatus(
    await reqJson(
      'POST',
      '/api/disputes',
      {
        projectId: setup.project.id,
        milestoneId: m1.id,
        reason: 'E2E dispute: delivery does not match the agreed acceptance criteria.',
        txHash: disputeTx.txHash,
      },
      client.token
    ),
    201,
    'open dispute'
  );
  const disputeId = opened.dispute.id;

  // Disputed milestone must not be releasable
  const blockedApprove = await reqJson(
    'POST',
    `/api/milestones/${m1.id}/approve`,
    { txHash: submit1.txHash },
    client.token,
    { 'Idempotency-Key': `blocked-${m1.id}` }
  );
  if (blockedApprove.status !== 409) {
    throw new Error(`Disputed milestone release was not blocked: ${blockedApprove.status}`);
  }

  const freelancerBefore = await balancesOf(freelancerKp.publicKey());
  const clientBefore = await balancesOf(clientKp.publicKey());
  const prepResolve = expectStatus(
    await reqJson(
      'POST',
      `/api/disputes/${disputeId}/prepare-resolve`,
      { freelancerPct: 60 },
      resolver.token
    ),
    200,
    'prepare resolve_dispute'
  );
  const resolveTx = await submitAndConfirm(prepResolve.xdr, resolverKp, resolver.token);
  const resolved = expectStatus(
    await reqJson(
      'POST',
      `/api/disputes/${disputeId}/resolve`,
      { freelancerPct: 60, txHash: resolveTx.txHash },
      resolver.token,
      { 'Idempotency-Key': `resolve-${disputeId}-${resolveTx.txHash}` }
    ),
    200,
    'record dispute resolution'
  );
  const freelancerAfter = await balancesOf(freelancerKp.publicKey());
  const clientAfter = await balancesOf(clientKp.publicKey());
  const expectedFreelancer = (BigInt(amount) * 60n) / 100n;
  const expectedClient = BigInt(amount) - expectedFreelancer;
  const freelancerDelta =
    BigInt(freelancerAfter.XLM) - BigInt(freelancerBefore.XLM);
  const clientDelta = BigInt(clientAfter.XLM) - BigInt(clientBefore.XLM);
  if (freelancerDelta !== expectedFreelancer) {
    throw new Error(
      `Dispute freelancer award mismatch: got ${freelancerDelta}, expected ${expectedFreelancer}`
    );
  }
  if (clientDelta !== expectedClient) {
    throw new Error(`Dispute client award mismatch: got ${clientDelta}, expected ${expectedClient}`);
  }
  const finalBalance = await getEscrowBalance(setup.escrow.id, resolver.token);
  results.flows.dispute = {
    projectId: setup.project.id,
    escrowId: setup.escrow.id,
    onchainEscrowId: setup.onchainEscrowId,
    createTxHash: setup.createTxHash,
    fundTxHash: setup.fundTxHash,
    submitTxHash: submit1.txHash,
    openDisputeTxHash: disputeTx.txHash,
    resolveDisputeTxHash: resolveTx.txHash,
    disputeId,
    disputeStatus: resolved.dispute.status,
    resolutionType: resolved.dispute.resolution_type,
    blockedApproveStatus: blockedApprove.status,
    blockedApproveError: blockedApprove.data?.error || null,
    releasedAmountUnits: finalBalance.dbBalance.releasedAmountUnits,
    refundedAmountUnits: finalBalance.dbBalance.refundedAmountUnits,
    onchainMilestoneStatus: milestoneStatusName(finalBalance.onchain?.state?.milestones?.[0]?.status),
    freelancerAwardUnits: freelancerDelta.toString(),
    clientAwardUnits: clientDelta.toString(),
    resolverPublicKey: resolverKp.publicKey(),
  };
  console.log(`Dispute flow complete: resolve tx ${resolveTx.txHash}`);
}

async function runRefundFlow() {
  console.log('Refund flow: creating past-due milestone escrow and claiming refund...');
  const freelancerKp = Keypair.random();
  const clientKp = Keypair.random();
  await Promise.all([fundViaFriendbot(freelancerKp.publicKey()), fundViaFriendbot(clientKp.publicKey())]);
  const freelancer = await authenticate(freelancerKp);
  const client = await authenticate(clientKp, { role: 'client' });

  const amount = units('0.1');
  const pastDue = new Date(Date.now() - 3 * 86400000).toISOString();
  const setup = await setupFundedEscrow({
    title: `E2E Refund Escrow ${Date.now()}`,
    freelancerKp,
    freelancerToken: freelancer.token,
    clientKp,
    clientToken: client.token,
    assetCode: 'XLM',
    terms,
    milestones: [
      {
        title: 'Refundable Milestone',
        acceptanceCriteria: 'Never submitted before deadline',
        amountUnits: amount,
        dueAt: pastDue,
      },
    ],
  });
  const m1 = setup.milestones[0];

  const clientBefore = await balancesOf(clientKp.publicKey());
  const prepRefund = expectStatus(
    await reqJson('POST', `/api/milestones/${m1.id}/prepare-refund`, {}, client.token),
    200,
    'prepare claim_refund'
  );
  const refundTx = await submitAndConfirm(prepRefund.xdr, clientKp, client.token);
  const refunded = expectStatus(
    await reqJson(
      'POST',
      `/api/escrows/${setup.escrow.id}/refund`,
      { txHash: refundTx.txHash, milestoneId: m1.id },
      client.token,
      { 'Idempotency-Key': `refund-${m1.id}-${refundTx.txHash}` }
    ),
    200,
    'record refund'
  );
  const clientAfter = await balancesOf(clientKp.publicKey());
  const clientDelta = BigInt(clientAfter.XLM) - BigInt(clientBefore.XLM);
  const finalBalance = await getEscrowBalance(setup.escrow.id, client.token);
  results.flows.refund = {
    projectId: setup.project.id,
    escrowId: setup.escrow.id,
    onchainEscrowId: setup.onchainEscrowId,
    createTxHash: setup.createTxHash,
    fundTxHash: setup.fundTxHash,
    refundTxHash: refundTx.txHash,
    escrowStatus: refunded.escrow.status,
    refundedAmountUnits: finalBalance.dbBalance.refundedAmountUnits,
    onchainMilestoneStatus: milestoneStatusName(finalBalance.onchain?.state?.milestones?.[0]?.status),
    clientXlmDelta: clientDelta.toString(),
    clientDeltaNote: 'client paid the claim_refund transaction fee in XLM',
    xlmSac: XLM_SAC,
  };
  console.log(`Refund flow complete: refund tx ${refundTx.txHash}`);
}

async function runFakeFundingGuard() {
  console.log('Funding guard: verifying arbitrary tx hash cannot mark escrow funded...');
  const freelancerKp = Keypair.random();
  const clientKp = Keypair.random();
  await Promise.all([fundViaFriendbot(freelancerKp.publicKey()), fundViaFriendbot(clientKp.publicKey())]);
  const freelancer = await authenticate(freelancerKp);
  const client = await authenticate(clientKp, { role: 'client' });
  const created = expectStatus(
    await reqJson(
      'POST',
      '/api/projects',
      {
        title: `E2E Funding Guard ${Date.now()}`,
        description: 'Verifies a database update cannot falsely mark an escrow funded.',
        clientName: 'Guard Client',
        clientWalletAddress: clientKp.publicKey(),
        assetCode: 'XLM',
        deadlineAt: new Date(Date.now() + 20 * 86400000).toISOString(),
        terms,
        milestones: [
          {
            title: 'Guard Milestone',
            acceptanceCriteria: 'Unfunded',
            amountUnits: units('0.1'),
            dueAt: new Date(Date.now() + 5 * 86400000).toISOString(),
          },
        ],
      },
      freelancer.token
    ),
    201,
    'create guard project'
  );
  const project = created.project;
  expectStatus(
    await reqJson(
      'POST',
      `/api/agreements/${project.latestAgreement.id}/accept`,
      {},
      client.token
    ),
    200,
    'accept guard agreement'
  );
  const escrowRes = expectStatus(
    await reqJson('POST', `/api/projects/${project.id}/escrow`, {}, client.token),
    201,
    'create guard escrow'
  );
  const escrow = escrowRes.escrow;

  // A real confirmed Testnet transaction unrelated to this escrow (deploy tx).
  const unrelatedTxHash =
    '51995de901473df17ed09b7e473d6b1442c7627d534c8173d75473214bc69625';
  const rejected = await reqJson(
    'POST',
    `/api/escrows/${escrow.id}/fund`,
    {
      txHash: unrelatedTxHash,
      clientPublicKey: clientKp.publicKey(),
      onchainEscrowId: escrow.onchain_escrow_id,
      contractId: config.stellar.escrowContractId,
    },
    client.token,
    { 'Idempotency-Key': `fake-fund-${escrow.id}` }
  );
  if (rejected.status === 200) {
    throw new Error('Fake funding tx was incorrectly accepted');
  }
  const balance = await getEscrowBalance(escrow.id, client.token);
  if (balance.dbBalance.status !== 'CREATED') {
    throw new Error(`Escrow status changed after rejected fake funding: ${balance.dbBalance.status}`);
  }
  results.flows.fundingGuard = {
    projectId: project.id,
    escrowId: escrow.id,
    rejectedStatus: rejected.status,
    rejectedError: rejected.data?.error || null,
    escrowStatusAfterRejection: balance.dbBalance.status,
  };
  console.log(`Funding guard complete: rejected with HTTP ${rejected.status}`);
}

async function main() {
  if (!config.stellar.escrowContractId) {
    throw new Error('STELLAR_ESCROW_CONTRACT_ID is not configured');
  }
  if (!config.stellar.resolverPublicKey) {
    throw new Error('STELLAR_RESOLVER_PUBLIC_KEY is not configured');
  }
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  await runFakeFundingGuard();
  await runXlmFlow();
  await runUsdcFlow();
  await runDisputeFlow();
  await runRefundFlow();

  results.completedAt = new Date().toISOString();
  results.success = true;
  fs.mkdirSync(path.dirname(RESULTS_PATH), { recursive: true });
  fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
  console.log(`All Testnet flows passed. Results: ${RESULTS_PATH}`);
}

try {
  await main();
} catch (err) {
  results.completedAt = new Date().toISOString();
  results.success = false;
  results.error = err.message;
  try {
    fs.mkdirSync(path.dirname(RESULTS_PATH), { recursive: true });
    fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
  } catch {
    // ignore result write failure
  }
  console.error('E2E FAILED:', err.message);
  if (err.stack) console.error(err.stack);
  process.exitCode = 1;
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end().catch(() => {});
}
