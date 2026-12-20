import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { config } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import walletRoutes from './routes/wallets.js';
import projectRoutes from './routes/projects.js';
import agreementRoutes from './routes/agreements.js';
import escrowRoutes from './routes/escrows.js';
import milestoneRoutes from './routes/milestones.js';
import disputeRoutes from './routes/disputes.js';
import invoiceRoutes from './routes/invoices.js';
import analyticsRoutes from './routes/analytics.js';
import stellarRoutes from './routes/stellar.js';
import jobRoutes from './routes/jobs.js';
import submissionRoutes from './routes/submissions.js';
import conversationRoutes from './routes/conversations.js';
import notificationRoutes from './routes/notifications.js';
import extensionRoutes from './routes/extensions.js';
import dashboardRoutes from './routes/dashboard.js';

export function createApp() {
  const app = express();

  const allowedOrigins = new Set([config.frontendUrl]);
  if (config.nodeEnv !== 'production') {
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
  }

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    })
  );
  // 12MB allows base64-encoded deliverable uploads (max 8MB file each).
  app.use(express.json({ limit: '12mb' }));

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', limiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'invoicepilot-api',
      network: config.stellar.network,
      contractConfigured: Boolean(config.stellar.escrowContractId),
    });
  });

  app.get('/api/config/stellar', (_req, res) => {
    res.json({
      network: config.stellar.network,
      rpcUrl: config.stellar.rpcUrl,
      horizonUrl: config.stellar.horizonUrl,
      networkPassphrase: config.stellar.networkPassphrase,
      escrowContractId: config.stellar.escrowContractId || null,
      resolverPublicKey: config.stellar.resolverPublicKey || null,
      auth: {
        scheme: 'SEP-10',
        homeDomain: config.auth.homeDomain,
        webAuthDomain: config.auth.webAuthDomain,
        challengeTtlSeconds: config.auth.challengeTtlSeconds,
      },
      assets: {
        XLM: { code: 'XLM', sacAddress: config.stellar.xlmSacAddress },
        USDC: {
          code: 'USDC',
          issuer: config.stellar.usdcIssuer,
          sacAddress: config.stellar.usdcSacAddress,
        },
      },
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/wallets', walletRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/jobs', jobRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/conversations', conversationRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api', agreementRoutes);
  app.use('/api', escrowRoutes);
  app.use('/api', milestoneRoutes);
  app.use('/api', submissionRoutes);
  app.use('/api', extensionRoutes);
  app.use('/api/disputes', disputeRoutes);
  app.use('/api/invoices', invoiceRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/stellar', stellarRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
