import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { getTestnetAccountBalances, assertValidStellarPublicKey } from '../services/stellarService.js';

const router = Router();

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

// Wallet linking is intentionally NOT exposed: the only way a wallet becomes
// part of an account is by proving ownership through the SEP-10 challenge flow.

router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      'SELECT * FROM wallets WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows.length) throw new AppError(404, 'Wallet not found');
    if (rows[0].public_key === req.user.wallet_address) {
      throw new AppError(409, 'Cannot remove the wallet that is your active account identity');
    }
    await query('DELETE FROM wallets WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user.id,
    ]);
    res.json({ disconnected: true });
  } catch (err) {
    next(err);
  }
});

router.get('/:publicKey/balances', requireAuth, async (req, res, next) => {
  try {
    const normalized = req.params.publicKey.trim().toUpperCase();
    assertValidStellarPublicKey(normalized);
    if (normalized !== req.user.wallet_address) {
      throw new AppError(403, 'You can only read balances for your authenticated wallet');
    }
    const balances = await getTestnetAccountBalances(normalized);
    res.json(balances);
  } catch (err) {
    next(err);
  }
});

export default router;
