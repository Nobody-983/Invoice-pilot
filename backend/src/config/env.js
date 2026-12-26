import dotenv from 'dotenv';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { Asset, Keypair, Networks, StrKey } from '@stellar/stellar-sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
// Render web services expose RENDER_EXTERNAL_URL (and RENDER=true). Treat them
// as production even if NODE_ENV was left unset in the dashboard.
const isRenderService =
  process.env.RENDER === 'true' || Boolean(process.env.RENDER_EXTERNAL_URL);
const isProduction = nodeEnv === 'production' || isRenderService;

// Render/dashboard env values are sometimes pasted with surrounding quotes or
// trailing whitespace/newlines. Trim and strip matching outer quotes without
// altering the actual credential value.
function cleanEnvValue(value) {
  if (typeof value !== 'string') return '';
  let cleaned = value.trim();
  if (cleaned.length >= 2) {
    const quote = cleaned[0];
    if ((quote === '"' || quote === "'") && cleaned[cleaned.length - 1] === quote) {
      cleaned = cleaned.slice(1, -1).trim();
    }
  }
  return cleaned;
}

// Browsers send the Origin header without a trailing slash. FRONTEND_URL is
// normalized to a canonical origin so https://app/ matches https://app.
// In production a trailing slash is a common paste mistake that makes every
// browser request fail with an opaque CORS error, so it is rejected loudly.
function normalizeFrontendUrl(value, { production = false } = {}) {
  const raw = cleanEnvValue(value) || 'http://localhost:5173';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      'Invalid FRONTEND_URL: expected an absolute http(s) URL such as https://invoice-pilot-blush.vercel.app'
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid FRONTEND_URL: only http:// and https:// URLs are supported');
  }
  if (production && raw.endsWith('/')) {
    throw new Error(
      `Invalid FRONTEND_URL: ${raw} ends with a slash. Origins must not have one. ` +
        'Use the exact browser origin with no trailing slash, for example ' +
        'https://invoice-pilot-blush.vercel.app'
    );
  }
  return parsed.origin;
}

function hostOf(value) {
  const raw = cleanEnvValue(value);
  if (!raw) return '';
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).host;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

function boundedIntEnv(value, fallback, { min, max }) {
  const raw = cleanEnvValue(value);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

// AI is optional. Unknown providers and invalid numeric limits fail closed to
// the disabled default so a bad AI setting can never stop the application or
// make AI availability required for core workflows.
const AI_PROVIDERS = new Set(['none', 'openai-compatible', 'anthropic', 'gemini']);
const rawAiProvider = cleanEnvValue(process.env.AI_PROVIDER).toLowerCase();
const aiProvider = AI_PROVIDERS.has(rawAiProvider) ? rawAiProvider : 'none';

const networkPassphrase =
  cleanEnvValue(process.env.STELLAR_NETWORK_PASSPHRASE) || Networks.TESTNET;

const xlmSacAddress =
  cleanEnvValue(process.env.STELLAR_XLM_SAC_ADDRESS) ||
  Asset.native().contractId(networkPassphrase);

// Official Circle Stellar Testnet USDC issuer: GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
const usdcIssuer =
  cleanEnvValue(process.env.STELLAR_USDC_ISSUER) ||
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

const usdcSacAddress =
  cleanEnvValue(process.env.STELLAR_USDC_SAC_ADDRESS) ||
  new Asset('USDC', usdcIssuer).contractId(networkPassphrase);

const frontendUrl = normalizeFrontendUrl(process.env.FRONTEND_URL, {
  production: isProduction,
});
const port = Number(process.env.PORT || 4000);

const homeDomain = hostOf(process.env.AUTH_HOME_DOMAIN) || hostOf(frontendUrl);
const webAuthDomain =
  hostOf(process.env.AUTH_WEB_AUTH_DOMAIN) ||
  hostOf(process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`);

const DEFAULT_JWT_SECRET = 'invoicepilot_dev_secret_change_in_production';
const jwtSecret = cleanEnvValue(process.env.JWT_SECRET) || DEFAULT_JWT_SECRET;

if (isProduction) {
  if (!cleanEnvValue(process.env.JWT_SECRET)) {
    throw new Error(
      'Missing JWT_SECRET: configure a unique secret of at least 32 characters in production.'
    );
  }
  if (jwtSecret === DEFAULT_JWT_SECRET || jwtSecret.length < 32) {
    throw new Error(
      'Invalid JWT_SECRET: configure a unique secret of at least 32 characters in production.'
    );
  }
}

const AUTH_SECRET_PLACEHOLDER =
  /(YOUR_|REPLACE_|CHANGE_?ME|PLACEHOLDER|EXAMPLE|^<.*>$)/i;

function invalidAuthSecret(reason) {
  return new Error(`Invalid STELLAR_AUTH_SERVER_SECRET: ${reason}`);
}

/**
 * SEP-10 challenge signing key. This is the server's auth key (not a user
 * wallet key). Prefer STELLAR_AUTH_SERVER_SECRET in production; otherwise it
 * is derived deterministically from JWT_SECRET so restarts do not invalidate
 * in-flight challenges.
 */
function deriveAuthKeypair() {
  const secret = cleanEnvValue(process.env.STELLAR_AUTH_SERVER_SECRET);

  if (secret) {
    if (AUTH_SECRET_PLACEHOLDER.test(secret)) {
      throw invalidAuthSecret(
        'value looks like a placeholder. Set it to the existing Stellar Ed25519 secret seed (starts with "S").'
      );
    }
    if (secret.startsWith('G')) {
      throw invalidAuthSecret(
        'value is a Stellar public key ("G..."), but a secret seed ("S...") is required.'
      );
    }
    if (!secret.startsWith('S')) {
      throw invalidAuthSecret(
        'value is not a Stellar secret seed (it must start with "S").'
      );
    }
    if (!StrKey.isValidEd25519SecretSeed(secret)) {
      throw invalidAuthSecret(
        `value is not a valid Stellar Ed25519 secret seed (received ${secret.length} characters, expected 56). Check the environment variable for typos, truncation, or stray characters; the value is intentionally not logged.`
      );
    }
    return Keypair.fromSecret(secret);
  }

  if (isProduction) {
    throw new Error(
      'Missing STELLAR_AUTH_SERVER_SECRET: configure the existing SEP-10 server Stellar secret seed (starts with "S") in production.'
    );
  }

  const seed = crypto
    .createHash('sha256')
    .update(`invoicepilot-sep10-server:${jwtSecret}`)
    .digest();
  return Keypair.fromRawEd25519Seed(seed);
}

const allowedOrigins = isProduction
  ? [frontendUrl]
  : Array.from(
      new Set([frontendUrl, 'http://localhost:5173', 'http://127.0.0.1:5173'])
    );

export const config = {
  port,
  nodeEnv,
  isProduction,
  frontendUrl,
  jwtSecret,
  cors: {
    allowedOrigins,
  },
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://acknowlege@/invoicepilot?host=/var/run/postgresql',
  auth: {
    serverKeypair: deriveAuthKeypair(),
    homeDomain,
    webAuthDomain,
    challengeTtlSeconds: Number(process.env.AUTH_CHALLENGE_TTL_SECONDS || 300),
    sessionTtlHours: Number(process.env.AUTH_SESSION_TTL_HOURS || 24),
  },
  // Server-side only. Never expose apiKey through any API response or VITE_* var.
  ai: {
    provider: aiProvider,
    // API key: use the per-provider key, never expose Gemini key unless gemini is selected
    apiKey:
      aiProvider === 'gemini'
        ? (process.env.GEMINI_API_KEY || '')
        : (process.env.AI_API_KEY || ''),
    model:
      aiProvider === 'gemini' && process.env.GEMINI_MODEL
        ? process.env.GEMINI_MODEL
        : (aiProvider !== 'none' && process.env.AI_MODEL
          ? process.env.AI_MODEL
          : ''),
    baseUrl: cleanEnvValue(process.env.AI_BASE_URL),
    timeoutMs: boundedIntEnv(process.env.AI_TIMEOUT_MS, 20000, { min: 1000, max: 120000 }),
    maxOutputTokens: boundedIntEnv(process.env.AI_MAX_OUTPUT_TOKENS, 2000, {
      min: 128,
      max: 16000,
    }),
    rateLimitPer15Min: boundedIntEnv(process.env.AI_RATE_LIMIT_PER_15_MIN, 20, {
      min: 1,
      max: 1000,
    }),
    // Google Gen AI specific configuration (only active when gemini provider)
    gemini: {
      apiKey: aiProvider === 'gemini' ? (process.env.GEMINI_API_KEY || '') : '',
      model: aiProvider === 'gemini' ? (process.env.GEMINI_MODEL || '') : '',
    },
  },
  stellar: {
    network: cleanEnvValue(process.env.STELLAR_NETWORK) || 'TESTNET',
    rpcUrl: process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org',
    horizonUrl:
      process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org',
    networkPassphrase,
    escrowContractId: cleanEnvValue(process.env.STELLAR_ESCROW_CONTRACT_ID) || '',
    resolverPublicKey: cleanEnvValue(process.env.STELLAR_RESOLVER_PUBLIC_KEY) || '',
    xlmSacAddress,
    usdcIssuer,
    usdcSacAddress,
  },
};
