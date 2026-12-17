import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';

// Point tests at isolated invoicepilot_test database
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://acknowlege@/invoicepilot_test?host=/var/run/postgresql';
process.env.JWT_SECRET = 'test_secret_invoicepilot';

const { createApp } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = fs.readFileSync(
  path.resolve(__dirname, '../../database/migrations/001_initial_schema.sql'),
  'utf8'
);

let server;
let baseUrl;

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

test.before(async () => {
  await pool.query(migrationSql);
  await pool.query(
    'TRUNCATE users, wallets, projects, agreements, milestones, escrows, deliverables, revisions, disputes, transactions, invoices, notifications, idempotency_keys CASCADE'
  );
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('Backend API: auth, agreements, escrow guards, and analytics', async () => {
  // 1. Health & Stellar config
  const health = await reqJson('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.network, 'TESTNET');

  const stellarCfg = await reqJson('GET', '/api/config/stellar');
  assert.equal(stellarCfg.status, 200);
  assert.ok(stellarCfg.data.assets.XLM.sacAddress.startsWith('C'));
  assert.ok(stellarCfg.data.assets.USDC.sacAddress.startsWith('C'));

  // 2. Register Freelancer & Client
  const fReg = await reqJson('POST', '/api/auth/register', {
    name: 'Test Freelancer',
    email: 'freelancer@test.io',
    password: 'Password123!',
    role: 'freelancer',
  });
  assert.equal(fReg.status, 201);
  assert.ok(fReg.data.token);
  const freelancerToken = fReg.data.token;

  const cReg = await reqJson('POST', '/api/auth/register', {
    name: 'Test Client',
    email: 'client@test.io',
    password: 'Password123!',
    role: 'client',
  });
  assert.equal(cReg.status, 201);
  const clientToken = cReg.data.token;

  // Duplicate email rejected
  const dup = await reqJson('POST', '/api/auth/register', {
    name: 'Dup',
    email: 'freelancer@test.io',
    password: 'Password123!',
    role: 'freelancer',
  });
  assert.equal(dup.status, 409);

  // Wrong password rejected
  const badLogin = await reqJson('POST', '/api/auth/login', {
    email: 'freelancer@test.io',
    password: 'WrongPassword',
  });
  assert.equal(badLogin.status, 401);

  // 3. Wallet validation & linking
  const badWallet = await reqJson(
    'POST',
    '/api/wallets',
    { publicKey: 'NOT_A_VALID_STELLAR_KEY', network: 'TESTNET' },
    clientToken
  );
  assert.equal(badWallet.status, 400);

  const clientKp = Keypair.random();
  const linkRes = await reqJson(
    'POST',
    '/api/wallets',
    { publicKey: clientKp.publicKey(), network: 'TESTNET', provider: 'Freighter' },
    clientToken
  );
  assert.equal(linkRes.status, 201);
  assert.equal(linkRes.data.wallet.public_key, clientKp.publicKey());

  // 4. Role authorization: Client cannot create freelancer project
  const projectPayload = {
    title: 'Escrow Security Build',
    description: 'Build audited integration tests and dashboard.',
    clientName: 'Test Client',
    clientEmail: 'client@test.io',
    assetCode: 'USDC',
    deadlineAt: '2027-02-01T23:59:59.000Z',
    terms: {
      revisionAllowance: 2,
      reviewPeriodHours: 72,
      gracePeriodHours: 48,
      refundRule: 'Standard deadline + grace refund policy.',
      disputeCondition: '48h negotiation + resolver mediation.',
      handoverRequirement: 'Git repo handover after payment release.',
    },
    milestones: [
      {
        title: 'Milestone 1',
        acceptanceCriteria: 'Initial delivery',
        amountUnits: '5000000000', // $500
        dueAt: '2027-01-15T23:59:59.000Z',
      },
      {
        title: 'Milestone 2',
        acceptanceCriteria: 'Final delivery',
        amountUnits: '5000000000', // $500
        dueAt: '2027-02-01T23:59:59.000Z',
      },
    ],
  };

  const clientCreate = await reqJson('POST', '/api/projects', projectPayload, clientToken);
  assert.equal(clientCreate.status, 403);

  const projRes = await reqJson('POST', '/api/projects', projectPayload, freelancerToken);
  assert.equal(projRes.status, 201);
  const project = projRes.data.project;
  assert.equal(project.total_amount_units, '10000000000');
  const agId = project.latestAgreement.id;

  // 5. Escrow cannot be created before client accepts agreement
  const earlyEscrow = await reqJson(
    'POST',
    `/api/projects/${project.id}/escrow`,
    {},
    clientToken
  );
  assert.equal(earlyEscrow.status, 409);

  // Client requests revision -> Freelancer proposes v2 -> Both accept
  const reqRev = await reqJson(
    'PATCH',
    `/api/agreements/${agId}`,
    { revisionNote: 'Extend review period to 96h' },
    clientToken
  );
  assert.equal(reqRev.status, 200);
  assert.equal(reqRev.data.agreement.status, 'REVISION_REQUESTED');

  const v2Res = await reqJson(
    'POST',
    `/api/projects/${project.id}/agreement`,
    {
      terms: { ...projectPayload.terms, reviewPeriodHours: 96 },
      revisionNote: 'Updated review period to 96h',
    },
    freelancerToken
  );
  assert.equal(v2Res.status, 201);
  const v2Id = v2Res.data.agreement.id;

  const fAcc = await reqJson('POST', `/api/agreements/${v2Id}/accept`, {}, freelancerToken);
  assert.equal(fAcc.status, 200);
  assert.equal(fAcc.data.agreement.status, 'PROPOSED');

  const cAcc = await reqJson('POST', `/api/agreements/${v2Id}/accept`, {}, clientToken);
  assert.equal(cAcc.status, 200);
  assert.equal(cAcc.data.agreement.status, 'FINALIZED');

  // Cannot edit finalized agreement
  const editLocked = await reqJson(
    'PATCH',
    `/api/agreements/${v2Id}`,
    { revisionNote: 'Sneaky edit' },
    clientToken
  );
  assert.equal(editLocked.status, 409);

  // 6. Create Escrow & verify security guards on fund
  const escRes = await reqJson('POST', `/api/projects/${project.id}/escrow`, {}, clientToken);
  assert.equal(escRes.status, 201);
  const escrowId = escRes.data.escrow.id;

  // Reject wrong wallet ownership
  const strangerKp = Keypair.random();
  const wrongWalletFund = await reqJson(
    'POST',
    `/api/escrows/${escrowId}/fund`,
    {
      txHash: 'a'.repeat(64),
      clientPublicKey: strangerKp.publicKey(),
    },
    clientToken
  );
  assert.equal(wrongWalletFund.status, 403);

  // Reject invalid txHash format
  const badTxFormat = await reqJson(
    'POST',
    `/api/escrows/${escrowId}/fund`,
    {
      txHash: 'fake_tx_hash',
      clientPublicKey: clientKp.publicKey(),
    },
    clientToken
  );
  assert.equal(badTxFormat.status, 400);

  // 7. Analytics overview works cleanly
  const analyticsRes = await reqJson('GET', '/api/analytics/overview', null, freelancerToken);
  assert.equal(analyticsRes.status, 200);
  assert.equal(analyticsRes.data.metrics.releasedUsdcUnits, '0');
});
