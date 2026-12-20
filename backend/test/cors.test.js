import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Keypair } from '@stellar/stellar-sdk';

process.env.NODE_ENV = 'production';
process.env.FRONTEND_URL = 'https://invoice-pilot-blush.vercel.app';
process.env.JWT_SECRET = 'test_cors_secret_that_is_at_least_32_characters_long';
process.env.STELLAR_AUTH_SERVER_SECRET = Keypair.random().secret();

const { createApp } = await import('../src/app.js');

const PROD_ORIGIN = 'https://invoice-pilot-blush.vercel.app';

let server;
let baseUrl;

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('production preflight allows the exact frontend origin and required headers/methods', async () => {
  const res = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: 'OPTIONS',
    headers: {
      Origin: PROD_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type, authorization, idempotency-key',
    },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), PROD_ORIGIN);
  assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
  const methods = res.headers.get('access-control-allow-methods') || '';
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.match(methods, new RegExp(method));
  }
  const headers = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
  for (const header of ['content-type', 'authorization', 'idempotency-key']) {
    assert.ok(headers.includes(header), `missing allowed header ${header}`);
  }
  assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
});

test('actual request from frontend origin receives exact CORS header', async () => {
  const res = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: PROD_ORIGIN },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), PROD_ORIGIN);
  assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
});

test('unknown origins are rejected on preflight and receive no CORS headers', async () => {
  const preflight = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://evil.example',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);

  const actual = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(actual.status, 200);
  assert.equal(actual.headers.get('access-control-allow-origin'), null);
});

test('a trailing-slash origin does not match and gets no CORS header', async () => {
  const res = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://invoice-pilot-blush.vercel.app/' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('production does not allow localhost origins', async () => {
  const res = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5173',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});
