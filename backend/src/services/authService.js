import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { StrKey, WebAuth, TransactionBuilder } from '@stellar/stellar-sdk';
import { config } from '../config/env.js';
import { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';

export function normalizeWalletAddress(address) {
  if (typeof address !== 'string') {
    throw new AppError(400, 'Wallet address is required');
  }
  const normalized = address.trim().toUpperCase();
  if (!StrKey.isValidEd25519PublicKey(normalized)) {
    throw new AppError(400, 'Invalid Stellar Ed25519 public wallet address');
  }
  return normalized;
}

export function deriveUsername(walletAddress) {
  return `stellar_${walletAddress.slice(1, 9).toLowerCase()}`;
}

/**
 * SEP-10 style challenge: a Stellar transaction signed by the server key
 * containing a random nonce, home domain, web auth domain and time bounds.
 * The client wallet signs it to prove ownership of the private key.
 */
export async function issueChallenge(walletAddress) {
  const normalized = normalizeWalletAddress(walletAddress);
  const ttl = config.auth.challengeTtlSeconds;
  const serverKp = config.auth.serverKeypair;

  const challenge = WebAuth.buildChallengeTx(
    serverKp,
    normalized,
    config.auth.homeDomain,
    ttl,
    config.stellar.networkPassphrase,
    config.auth.webAuthDomain
  );

  const tx = TransactionBuilder.fromXDR(challenge, config.stellar.networkPassphrase);
  const challengeHash = tx.hash().toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();

  await query(
    `INSERT INTO auth_challenges (challenge_hash, wallet_address, network, nonce, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [challengeHash, normalized, config.stellar.network, nonce, expiresAt]
  );

  return {
    challenge,
    walletAddress: normalized,
    network: config.stellar.network,
    networkPassphrase: config.stellar.networkPassphrase,
    homeDomain: config.auth.homeDomain,
    webAuthDomain: config.auth.webAuthDomain,
    expiresAt,
  };
}

/**
 * Verify the signed challenge and establish a revocable session.
 * Enforces: configured network, known challenge, not expired, single-use,
 * server signature, client signature, client address match.
 */
export async function verifyChallengeAndCreateSession({
  walletAddress,
  signedChallenge,
  networkPassphrase,
}) {
  const normalized = normalizeWalletAddress(walletAddress);

  // Explicit network guard (wallet on wrong network must be rejected clearly)
  if (
    networkPassphrase &&
    networkPassphrase !== config.stellar.networkPassphrase
  ) {
    throw new AppError(
      400,
      `Unsupported Stellar network. InvoicePilot requires ${config.stellar.network}.`
    );
  }

  const serverKp = config.auth.serverKeypair;

  let parsedTx;
  try {
    parsedTx = TransactionBuilder.fromXDR(signedChallenge, config.stellar.networkPassphrase);
  } catch {
    throw new AppError(401, 'Challenge is not a valid Stellar transaction for the expected network');
  }
  const challengeHash = parsedTx.hash().toString('hex');

  const challengeRes = await query(
    'SELECT * FROM auth_challenges WHERE challenge_hash = $1',
    [challengeHash]
  );
  if (!challengeRes.rows.length) {
    throw new AppError(401, 'Unknown authentication challenge');
  }
  const stored = challengeRes.rows[0];
  if (stored.used_at) {
    throw new AppError(401, 'Authentication challenge has already been used');
  }
  if (new Date(stored.expires_at).getTime() <= Date.now()) {
    throw new AppError(401, 'Authentication challenge has expired');
  }
  if (
    stored.wallet_address !== normalized ||
    stored.network !== config.stellar.network
  ) {
    throw new AppError(401, 'Challenge does not match the supplied wallet or network');
  }

  // Cryptographic verification: server signature, timebounds, home domain,
  // client signature over the exact challenge transaction.
  let verifiedClient;
  try {
    const read = WebAuth.readChallengeTx(
      signedChallenge,
      serverKp.publicKey(),
      config.stellar.networkPassphrase,
      config.auth.homeDomain,
      config.auth.webAuthDomain
    );
    verifiedClient = read.clientAccountID;
    if (verifiedClient !== normalized) {
      throw new AppError(401, 'Challenge was signed by a different wallet');
    }
    WebAuth.verifyChallengeTxSigners(
      signedChallenge,
      serverKp.publicKey(),
      config.stellar.networkPassphrase,
      [normalized],
      config.auth.homeDomain,
      config.auth.webAuthDomain
    );
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'Invalid wallet signature for this challenge');
  }

  // Atomic single-use consumption (blocks replay races)
  const consume = await query(
    `UPDATE auth_challenges
     SET used_at = NOW()
     WHERE challenge_hash = $1 AND used_at IS NULL AND expires_at > NOW()
     RETURNING id`,
    [challengeHash]
  );
  if (!consume.rowCount) {
    throw new AppError(401, 'Authentication challenge is expired or already used');
  }

  // Find or create wallet-identified user
  let userRes = await query(
    `SELECT id, wallet_address, username, avatar_url, role, company, created_at, updated_at
     FROM users WHERE wallet_address = $1`,
    [normalized]
  );
  let user = userRes.rows[0] || null;
  let created = false;

  if (!user) {
    const username = deriveUsername(normalized);
    userRes = await query(
      `INSERT INTO users (wallet_address, username, role)
       VALUES ($1, $2, 'freelancer')
       RETURNING id, wallet_address, username, avatar_url, role, company, created_at, updated_at`,
      [normalized, username]
    );
    user = userRes.rows[0];
    created = true;
  }

  // A wallet connection is only persisted after this cryptographic proof
  await query(
    `INSERT INTO wallets (user_id, public_key, network, provider, is_primary, verified_at)
     VALUES ($1, $2, $3, 'StellarWallet', TRUE, NOW())
     ON CONFLICT (user_id, public_key, network)
     DO UPDATE SET verified_at = NOW(), is_primary = TRUE`,
    [user.id, normalized, config.stellar.network]
  );

  const jti = crypto.randomUUID();
  const expiresAt = new Date(
    Date.now() + config.auth.sessionTtlHours * 3600 * 1000
  );
  await query(
    `INSERT INTO auth_sessions (user_id, wallet_address, jti, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [user.id, normalized, jti, expiresAt.toISOString()]
  );

  const token = jwt.sign(
    { sub: user.id, wallet: normalized, role: user.role, jti },
    config.jwtSecret,
    { expiresIn: `${config.auth.sessionTtlHours}h` }
  );

  return {
    token,
    user,
    wallet: {
      publicKey: normalized,
      network: config.stellar.network,
      verifiedAt: new Date().toISOString(),
    },
    isNewUser: created,
    expiresAt: expiresAt.toISOString(),
  };
}
