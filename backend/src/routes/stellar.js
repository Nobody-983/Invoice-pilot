import { Router } from 'express';
import { z } from 'zod';
import { TransactionBuilder } from '@stellar/stellar-sdk';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import {
  submitSignedTransaction,
  verifyStellarTransaction,
} from '../services/stellarService.js';
import { config } from '../config/env.js';

const router = Router();

const submitSchema = z.object({
  signedXdr: z.string().min(100).max(200000),
});

router.post('/submit', requireAuth, validateBody(submitSchema), async (req, res, next) => {
  try {
    let tx;
    try {
      tx = TransactionBuilder.fromXDR(
        req.validatedBody.signedXdr,
        config.stellar.networkPassphrase
      );
    } catch {
      throw new AppError(400, 'Signed transaction XDR is invalid for Stellar Testnet');
    }
    if (tx.source !== req.user.wallet_address) {
      throw new AppError(403, 'Transaction source account must be your authenticated Stellar wallet');
    }
    const result = await submitSignedTransaction(req.validatedBody.signedXdr);
    res.status(202).json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/tx/:hash', requireAuth, async (req, res, next) => {
  try {
    const verification = await verifyStellarTransaction(req.params.hash);
    res.json(verification);
  } catch (err) {
    next(err);
  }
});

router.get('/network', (_req, res) => {
  res.json({
    network: config.stellar.network,
    networkPassphrase: config.stellar.networkPassphrase,
    rpcUrl: config.stellar.rpcUrl,
    horizonUrl: config.stellar.horizonUrl,
    escrowContractConfigured: Boolean(config.stellar.escrowContractId),
  });
});

export default router;
