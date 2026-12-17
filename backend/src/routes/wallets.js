import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import {
  assertValidStellarPublicKey,
  getTestnetAccountBalances,
} from '../services/stellarService.js';

const router = Router();

const linkWalletSchema = z.object({
  publicKey: z.string().min(56).max(64),
  network: z.enum(['TESTNET', 'MAINNET']).default('TESTNET'),
  provider: z.string().min(1).max(64).default('Freighter'),
});

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      'SELECT id, public_key, network, provider, is_primary, verified_at, created_at FROM wallets WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json({ wallets: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, validateBody(linkWalletSchema), async (req, res, next) => {
  try {
    const { publicKey, network, provider } = req.validatedBody;
    assertValidStellarPublicKey(publicKey);

    if (network !== 'TESTNET') {
      throw new AppError(400, 'InvoicePilot hackathon mode operates on Stellar TESTNET only.');
    }

    await query('UPDATE wallets SET is_primary = FALSE WHERE user_id = $1', [req.user.id]);

    const { rows } = await query(
      `INSERT INTO wallets (user_id, public_key, network, provider, is_primary, verified_at)
       VALUES ($1, $2, $3, $4, TRUE, NOW())
       ON CONFLICT (user_id, public_key, network)
       DO UPDATE SET is_primary = TRUE, provider = EXCLUDED.provider, verified_at = NOW()
       RETURNING id, public_key, network, provider, is_primary, verified_at`,
      [req.user.id, publicKey, network, provider]
    );

    res.status(201).json({ wallet: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const { rowCount } = await query(
      'DELETE FROM wallets WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rowCount) {
      throw new AppError(404, 'Wallet not found');
    }
    res.json({ disconnected: true });
  } catch (err) {
    next(err);
  }
});

router.get('/:publicKey/balances', requireAuth, async (req, res, next) => {
  try {
    const balances = await getTestnetAccountBalances(req.params.publicKey);
    res.json(balances);
  } catch (err) {
    next(err);
  }
});

export default router;
