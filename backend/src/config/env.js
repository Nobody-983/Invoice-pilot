import dotenv from 'dotenv';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { Asset, Keypair, Networks } from '@stellar/stellar-sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const networkPassphrase =
  process.env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;

const xlmSacAddress =
  process.env.STELLAR_XLM_SAC_ADDRESS ||
  Asset.native().contractId(networkPassphrase);

// Official Circle Stellar Testnet USDC issuer: GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
const usdcIssuer =
  process.env.STELLAR_USDC_ISSUER ||
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

const usdcSacAddress =
  process.env.STELLAR_USDC_SAC_ADDRESS ||
  new Asset('USDC', usdcIssuer).contractId(networkPassphrase);

const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
const port = Number(process.env.PORT || 4000);

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const homeDomain = process.env.AUTH_HOME_DOMAIN || hostOf(frontendUrl);
const webAuthDomain =
  process.env.AUTH_WEB_AUTH_DOMAIN || hostOf(`http://localhost:${port}`);

const jwtSecret =
  process.env.JWT_SECRET || 'invoicepilot_dev_secret_change_in_production';

/**
 * SEP-10 challenge signing key. This is the server's auth key (not a user
 * wallet key). Prefer STELLAR_AUTH_SERVER_SECRET in production; otherwise it
 * is derived deterministically from JWT_SECRET so restarts do not invalidate
 * in-flight challenges.
 */
function deriveAuthKeypair() {
  if (process.env.STELLAR_AUTH_SERVER_SECRET) {
    return Keypair.fromSecret(process.env.STELLAR_AUTH_SERVER_SECRET);
  }
  const seed = crypto
    .createHash('sha256')
    .update(`invoicepilot-sep10-server:${jwtSecret}`)
    .digest();
  return Keypair.fromRawEd25519Seed(seed);
}

export const config = {
  port,
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl,
  jwtSecret,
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
  stellar: {
    network: process.env.STELLAR_NETWORK || 'TESTNET',
    rpcUrl: process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org',
    horizonUrl:
      process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org',
    networkPassphrase,
    escrowContractId: process.env.STELLAR_ESCROW_CONTRACT_ID || '',
    resolverPublicKey: process.env.STELLAR_RESOLVER_PUBLIC_KEY || '',
    xlmSacAddress,
    usdcIssuer,
    usdcSacAddress,
  },
};
