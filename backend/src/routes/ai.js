import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { AiError } from '../services/ai/provider.js';
import {
  aiStatusSchema,
  agreementAnalyzeRequestSchema,
  milestoneSuggestRequestSchema,
} from '../services/ai/schemas.js';
import {
  analyzeAgreement,
  buildProjectAgreementDocument,
  loadProjectAgreementData,
} from '../services/ai/agreementService.js';
import { suggestMilestones } from '../services/ai/milestoneService.js';
import { getAuthorizedProject } from '../services/ai/projectAccessService.js';

export function toAppError(err) {
  if (err instanceof AiError) {
    return new AppError(
      err.statusCode,
      err.message,
      err.details,
      err.code,
      err.retryAfterSeconds
    );
  }
  return err;
}

// Wraps an AI route handler so sanitized AI errors flow through the shared
// error handler. Future AI endpoints must use this wrapper and remain
// read-only: no wallet signing, escrow, contract or financial DB mutations.
export function aiRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      next(toAppError(err));
    }
  };
}

export function createAiRouter({
  aiProvider,
  rateLimitOptions = {},
  authMiddleware = requireAuth,
} = {}) {
  if (
    !aiProvider ||
    typeof aiProvider.getStatus !== 'function' ||
    typeof aiProvider.generateStructured !== 'function'
  ) {
    throw new TypeError('createAiRouter requires an AI provider');
  }
  if (typeof authMiddleware !== 'function') {
    throw new TypeError('createAiRouter authMiddleware must be a function');
  }

  const router = Router();

  const limiter = rateLimit({
    windowMs: rateLimitOptions.windowMs ?? 15 * 60 * 1000,
    max: rateLimitOptions.max ?? config.ai.rateLimitPer15Min,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id || req.ip || 'anonymous',
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many AI requests. Please wait and try again.',
        code: 'AI_LOCAL_RATE_LIMITED',
      });
    },
  });

  router.use(authMiddleware, limiter);

  router.get(
    '/status',
    aiRoute((req, res) => {
      // Enforce the strict status contract so a provider bug can never leak
      // extra configuration fields (such as apiKey) through this endpoint.
      const parsed = aiStatusSchema.safeParse(aiProvider.getStatus());
      if (!parsed.success) {
        throw new AppError(500, 'AI status is unavailable');
      }
      res.json(parsed.data);
    })
  );

  // Phase 2: read-only Agreement Intelligence. Never accepts, signs, modifies
  // or persists the agreement; no database writes.
  router.post(
    '/agreements/analyze',
    validateBody(agreementAnalyzeRequestSchema),
    aiRoute(async (req, res) => {
      const body = req.validatedBody;

      if (body.text !== undefined) {
        const result = await analyzeAgreement({
          aiProvider,
          text: body.text,
          source: 'text',
        });
        return res.json(result);
      }

      // Authorize before loading any project data or calling the provider.
      const project = await getAuthorizedProject(body.projectId, req.user);
      const { agreement, milestones } = await loadProjectAgreementData(project.id);
      if (!agreement) {
        throw new AppError(404, 'No agreement found for this project');
      }
      const projectDocument = buildProjectAgreementDocument({
        project,
        agreement,
        milestones,
      });
      const result = await analyzeAgreement({
        aiProvider,
        projectDocument,
        source: 'project',
        projectId: project.id,
        agreementVersion: agreement.version,
      });
      return res.json(result);
    })
  );

  // Phase 3: Milestone Assistant. Read-only suggestions; amounts are computed
  // server-side in BigInt and nothing is persisted as project/milestone rows.
  router.post(
    '/milestones/suggest',
    validateBody(milestoneSuggestRequestSchema),
    aiRoute(async (req, res) => {
      const result = await suggestMilestones({ aiProvider, ...req.validatedBody });
      return res.json(result);
    })
  );

  return router;
}
