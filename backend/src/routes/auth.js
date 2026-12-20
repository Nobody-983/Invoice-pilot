import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import {
  issueChallenge,
  verifyChallengeAndCreateSession,
  normalizeWalletAddress,
} from '../services/authService.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait and try again.' },
});

const challengeSchema = z.object({
  walletAddress: z.string().min(56).max(64),
});

const verifySchema = z.object({
  walletAddress: z.string().min(56).max(64),
  signedChallenge: z.string().min(100).max(100000),
  networkPassphrase: z.string().max(160).optional(),
});

const profileSchema = z.object({
  username: z.string().min(2).max(60).nullable().optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  role: z.enum(['freelancer', 'client']).optional(),
  company: z.string().max(160).nullable().optional(),
});

/**
 * POST /api/auth/challenge
 * Step 1 of SEP-10 style authentication: requests a single-use, short-lived
 * challenge transaction for a Stellar public key. No email, no password.
 */
router.post('/challenge', authLimiter, validateBody(challengeSchema), async (req, res, next) => {
  try {
    const walletAddress = normalizeWalletAddress(req.validatedBody.walletAddress);
    const issued = await issueChallenge(walletAddress);
    res.json(issued);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/verify
 * Step 2: verifies the SEP-10 challenge transaction signatures against the
 * configured network + server account, enforces expiry/single-use, then
 * creates or retrieves the wallet-identified user and issues a session JWT.
 */
router.post('/verify', authLimiter, validateBody(verifySchema), async (req, res, next) => {
  try {
    const result = await verifyChallengeAndCreateSession(req.validatedBody);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await query(
      'UPDATE auth_sessions SET revoked_at = NOW() WHERE jti = $1 AND user_id = $2',
      [req.session.jti, req.user.id]
    );
    res.json({ loggedOut: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const walletsRes = await query(
      'SELECT id, public_key, network, provider, is_primary, verified_at FROM wallets WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json({ user: req.user, wallets: walletsRes.rows });
  } catch (err) {
    next(err);
  }
});

router.patch('/profile', requireAuth, validateBody(profileSchema), async (req, res, next) => {
  try {
    const { username, avatarUrl, role, company } = req.validatedBody;
    const fields = [];
    const params = [];
    const set = (col, val) => {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    };

    if (username !== undefined) {
      set('username', username ? username.trim() : null);
    }
    if (avatarUrl !== undefined) set('avatar_url', avatarUrl);
    if (role !== undefined) set('role', role);
    if (company !== undefined) set('company', company);

    if (!fields.length) {
      throw new AppError(400, 'No profile changes supplied');
    }

    params.push(req.user.id);
    try {
      const { rows } = await query(
        `UPDATE users SET ${fields.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length}
         RETURNING id, wallet_address, username, avatar_url, role, company, created_at, updated_at`,
        params
      );
      res.json({ user: rows[0] });
    } catch (err) {
      if (err?.code === '23505') {
        throw new AppError(409, 'That username is already taken');
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

export default router;
