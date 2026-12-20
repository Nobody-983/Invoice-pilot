import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..');
const envModulePath = path.resolve(backendDir, 'src/config/env.js');

function runConfig(overrides = {}, expression = 'JSON.stringify(config)') {
  const script = `
    import { config } from ${JSON.stringify(envModulePath)};
    console.log(${expression});
  `;
  const env = { ...process.env, ...overrides };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete env[key];
  }
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: backendDir,
    env,
    encoding: 'utf8',
  });
}

const baseProdEnv = {
  NODE_ENV: 'production',
  FRONTEND_URL: 'https://invoice-pilot-blush.vercel.app',
  JWT_SECRET: 'test_jwt_secret_that_is_definitely_long_enough_1234567890',
  STELLAR_AUTH_SERVER_SECRET: Keypair.random().secret(),
  AUTH_HOME_DOMAIN: 'invoice-pilot-blush.vercel.app',
  AUTH_WEB_AUTH_DOMAIN: 'invoice-pilot-b8su.onrender.com',
};

test('FRONTEND_URL trailing slash is rejected in production and dev still normalizes', () => {
  const res = runConfig(
    {
      NODE_ENV: 'test',
      FRONTEND_URL: 'https://invoice-pilot-blush.vercel.app/',
      JWT_SECRET: 'test_secret_invoicepilot',
      STELLAR_AUTH_SERVER_SECRET: '',
      AUTH_HOME_DOMAIN: '',
      AUTH_WEB_AUTH_DOMAIN: '',
      RENDER: '',
      RENDER_EXTERNAL_URL: '',
    },
    'JSON.stringify({ frontendUrl: config.frontendUrl, allowedOrigins: config.cors.allowedOrigins, auth: config.auth.homeDomain, webAuthDomain: config.auth.webAuthDomain })'
  );
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout.trim());
  assert.equal(parsed.frontendUrl, 'https://invoice-pilot-blush.vercel.app');
  assert.deepEqual(parsed.allowedOrigins, [
    'https://invoice-pilot-blush.vercel.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
  assert.equal(parsed.auth, 'invoice-pilot-blush.vercel.app');
  assert.equal(parsed.webAuthDomain, 'localhost:4000');
});

test('production rejects FRONTEND_URL with a trailing slash', () => {
  const res = runConfig({
    ...baseProdEnv,
    FRONTEND_URL: 'https://invoice-pilot-blush.vercel.app/',
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /trailing slash/i);
  assert.match(res.stderr, /FRONTEND_URL/i);
});

test('production only allows the exact frontend origin (no trailing slash allowed)', () => {
  const res = runConfig(
    baseProdEnv,
    'JSON.stringify({ frontendUrl: config.frontendUrl, allowedOrigins: config.cors.allowedOrigins })'
  );
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout.trim());
  assert.equal(parsed.frontendUrl, 'https://invoice-pilot-blush.vercel.app');
  assert.deepEqual(parsed.allowedOrigins, ['https://invoice-pilot-blush.vercel.app']);
});

test('valid secret seed with surrounding quotes and whitespace is accepted', () => {
  const kp = Keypair.random();
  const res = runConfig(
    {
      ...baseProdEnv,
      STELLAR_AUTH_SERVER_SECRET: `  "${kp.secret()}"\n`,
    },
    'config.auth.serverKeypair.publicKey()'
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim(), kp.publicKey());
});

test('placeholder secret fails with an actionable error that does not leak the value', () => {
  const secret = 'YOUR_EXISTING_STELLAR_AUTH_SERVER_SECRET';
  const res = runConfig({ ...baseProdEnv, STELLAR_AUTH_SERVER_SECRET: secret });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /STELLAR_AUTH_SERVER_SECRET/);
  assert.match(res.stderr, /placeholder/i);
  assert.equal(res.stderr.includes(secret), false);
});

test('public key supplied as server secret fails clearly without leaking it', () => {
  const publicKey = Keypair.random().publicKey();
  const res = runConfig({ ...baseProdEnv, STELLAR_AUTH_SERVER_SECRET: publicKey });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /STELLAR_AUTH_SERVER_SECRET/);
  assert.match(res.stderr, /public key/i);
  assert.equal(res.stderr.includes(publicKey), false);
});

test('malformed secret seed fails with length hint and no secret leakage', () => {
  const secret = `S${'A'.repeat(55)}`;
  const res = runConfig({ ...baseProdEnv, STELLAR_AUTH_SERVER_SECRET: secret });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /STELLAR_AUTH_SERVER_SECRET/);
  assert.match(res.stderr, /56/);
  assert.equal(res.stderr.includes(secret), false);
});

test('missing secret seed fails clearly in production', () => {
  const res = runConfig({ ...baseProdEnv, STELLAR_AUTH_SERVER_SECRET: '' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /Missing STELLAR_AUTH_SERVER_SECRET/);
});

test('missing secret seed still derives deterministically in development', () => {
  const res = runConfig(
    {
      NODE_ENV: 'development',
      FRONTEND_URL: 'http://localhost:5173',
      JWT_SECRET: 'dev_secret',
      STELLAR_AUTH_SERVER_SECRET: '',
      RENDER: '',
      RENDER_EXTERNAL_URL: '',
    },
    'config.auth.serverKeypair.publicKey()'
  );
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout.trim(), /^G[A-Z0-9]{55}$/);
});

test('invalid JWT_SECRET fails clearly in production', () => {
  const res = runConfig({ ...baseProdEnv, JWT_SECRET: 'short' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /JWT_SECRET/);
});
