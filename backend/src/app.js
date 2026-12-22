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
import { createAiRouter } from './routes/ai.js';
import { createAiProvider } from './services/ai/provider.js';

export function createApp({
  aiProvider = createAiProvider(config.ai, { isProduction: config.isProduction }),
  aiRateLimit = {},
} = {}) {
  const app = express();

  const allowedOrigins = new Set(config.cors.allowedOrigins);

  const corsOptions = {
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      // Unknown origins receive no CORS headers (never a wildcard).
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'Accept'],
    optionsSuccessStatus: 204,
    maxAge: 600,
  };

  // Reject disallowed preflight requests explicitly. Non-preflight requests
  // from unknown origins continue without CORS headers, so the browser blocks
  // them while same-origin/API clients are unaffected.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS' && origin && !allowedOrigins.has(origin)) {
      return res.status(403).json({ error: 'Origin not allowed by CORS' });
    }
    return next();
  });

  // Handles OPTIONS preflight (204) before routes and rate limiting.
  app.use(cors(corsOptions));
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
  app.use('/api/ai', createAiRouter({ aiProvider, rateLimitOptions: aiRateLimit }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
