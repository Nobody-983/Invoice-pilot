import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { AiError, AI_ERROR_CODES } from '../services/ai/provider.js';
import {
  aiStatusSchema,
  agreementAnalyzeRequestSchema,
  assistantRequestSchema,
  milestoneSuggestRequestSchema,
} from '../services/ai/schemas.js';
import {
  analyzeAgreement,
  buildProjectAgreementDocument,
  loadProjectAgreementData,
} from '../services/ai/agreementService.js';
import {
  answerProjectQuestion,
  buildProjectAssistantSnapshot,
  loadProjectAssistantData,
} from '../services/ai/assistantService.js';
import { suggestMilestones } from '../services/ai/milestoneService.js';
import {
  evaluateProjectRisk,
  generateRiskNarrative,
  loadProjectRiskEvidence,
  RISK_DISCLAIMER,
  RISK_ENGINE_VERSION,
} from '../services/ai/riskService.js';
import { getAuthorizedProject } from '../services/ai/projectAccessService.js';
import {
  buildDisputeAssistantPrompt,
  disputeSuggestionSchema,
  disputeResponseSchema,
  messageAssistantSchema,
  messageResponseSchema,
} from '../services/ai/schemas.js';

const projectIdParamSchema = z.string().uuid();

function assertProjectIdParam(value) {
  const parsed = projectIdParamSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError(400, 'Invalid project id');
  }
  return parsed.data;
}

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

  // Phase 4: deterministic Project Risk Intelligence. The score/level comes
  // only from server-side rules over real records; AI narrative is optional
  // supplemental text and its failure never fails or changes the assessment.
  router.post(
    '/risk/projects/:id/analyze',
    aiRoute(async (req, res) => {
      const projectId = assertProjectIdParam(req.params.id);
      const project = await getAuthorizedProject(projectId, req.user);
      const evidence = await loadProjectRiskEvidence(project.id);
      const assessment = evaluateProjectRisk({ project, ...evidence }, { now: new Date() });

      let aiNarrative = null;
      let aiNarrativeStatus = 'DISABLED';
      if (aiProvider.getStatus().configured) {
        try {
          aiNarrative = await generateRiskNarrative({ aiProvider, assessment });
          aiNarrativeStatus = 'OK';
        } catch (err) {
          aiNarrative = null;
          aiNarrativeStatus =
            err instanceof AiError && err.code === AI_ERROR_CODES.INVALID_RESPONSE
              ? 'INVALID'
              : 'FAILED';
        }
      }

      res.json({
        assessment,
        aiNarrative,
        meta: {
          engine: RISK_ENGINE_VERSION,
          readOnly: true,
          aiNarrativeUsed: Boolean(aiNarrative),
          aiNarrativeStatus,
          disclaimer: RISK_DISCLAIMER,
        },
      });
    })
  );

  // Phase 5: read-only Project Assistant. Server builds a minimal authorized
  // snapshot for this project only; no tools, no DB writes, no financial or
  // project mutations.
  router.post(
    '/projects/:id/assistant',
    validateBody(assistantRequestSchema),
    aiRoute(async (req, res) => {
      const projectId = assertProjectIdParam(req.params.id);
      const project = await getAuthorizedProject(projectId, req.user);
      const { agreement, milestones, escrow, disputes } = await loadProjectAssistantData(
        project.id
      );
      const snapshot = buildProjectAssistantSnapshot({
        project,
        agreement,
        milestones,
        escrow,
        disputes,
      });
      const result = await answerProjectQuestion({
        aiProvider,
        snapshot,
        messages: req.validatedBody.messages,
        projectId: project.id,
      });
      return res.json(result);
    })
  );

  // Phase 6: Dispute Assistant. Read-only AI help for organizing evidence,
  // summarizing disagreements, and drafting dispute explanations. AI must not
  // decide who wins a dispute - all actions require explicit user authorization.
  router.post(
    '/disputes/assistant',
    validateBody(disputeSuggestionSchema),
    aiRoute(async (req, res) => {
      const { projectId, milestoneId, disputeId, context } = req.validatedBody;

      // Authorize: user must be a participant in the project
      const project = await getAuthorizedProject(projectId, req.user);

      // Load dispute data if disputeId provided
      let disputeData = null;
      if (disputeId) {
        const [disputeRes] = await query(
          `SELECT d.*, m.milestone_index, m.title AS milestone_title, m.amount_units,
                   p.freelancer_id, p.client_id, p.client_wallet_address
            FROM disputes d
            JOIN milestones m ON m.id = d.milestone_id
            JOIN projects p ON p.id = d.project_id
            WHERE d.id = $1 AND d.project_id = $2`,
          [disputeId, projectId]
        );
        if (!disputeRes.rows.length) {
          throw new AppError(404, 'Dispute not found for this project');
        }
        disputeData = disputeRes.rows[0];
      }

      // Build the AI prompt from the dispute context
      const prompt = buildDisputeAssistantPrompt({
        project,
        disputeData,
        context,
        milestoneId,
      });

      // Call the AI provider for structured dispute assistance
      const raw = await aiProvider.generateStructured({
        system: 'You are InvoicePilot\'s Dispute Assistant. Help the user organize evidence, summarize disagreements, and draft professional dispute explanations. Never decide who wins a dispute. All suggestions require user approval. Return valid JSON only.',
        user: prompt,
        schema: disputeResponseSchema,
      });

      const validated = disputeResponseSchema.safeParse(raw);
      if (!validated.success) {
        throw new AiError(
          AI_ERROR_CODES.INVALID_RESPONSE,
          'AI dispute response did not match the expected structure.',
          {
            statusCode: 502,
            details: {
              issues: validated.error.errors.map((issue) => ({
                path: issue.path.join('.'),
                code: issue.code,
              })),
            },
          }
        );
      }

      res.json({
        disputeId: disputeId || null,
        projectId: project.id,
        suggestions: validated.data,
        meta: {
          aiGenerated: true,
          readOnly: true,
          generatedAt: new Date().toISOString(),
        },
      });
    })
  );

  // Phase 7: Message Assistant. Read-only AI help for drafting professional
  // messages, rewriting unclear messages, and improving communication between
  // employers and freelancers. Summarizes long conversations when authorized.
  router.post(
    '/messages/assistant',
    validateBody(messageAssistantSchema),
    aiRoute(async (req, res) => {
      const { conversationId, projectId, messageBody, action } = req.validatedBody;

      // Authorize: user must have access to this project/conversation
      let project;
      if (projectId) {
        project = await getAuthorizedProject(projectId, req.user);
      }

      // Build the AI prompt based on the action
      const prompt = buildMessageAssistantPrompt({
        conversationId,
        project,
        messageBody,
        action,
      });

      // Call the AI provider for structured message assistance
      const raw = await aiProvider.generateStructured({
        system: 'You are InvoicePilot\'s Message Assistant. Help users draft professional messages, rewrite unclear messages, and improve communication between employers and freelancers. Return valid JSON only.',
        user: prompt,
        schema: messageResponseSchema,
      });

      const validated = messageResponseSchema.safeParse(raw);
      if (!validated.success) {
        throw new AiError(
          AI_ERROR_CODES.INVALID_RESPONSE,
          'AI message response did not match the expected structure.',
          {
            statusCode: 502,
            details: {
              issues: validated.error.errors.map((issue) => ({
                path: issue.path.join('.'),
                code: issue.code,
              })),
            },
          }
        );
      }

      res.json({
        conversationId: conversationId || null,
        projectId: project?.id || null,
        suggestions: validated.data,
        meta: {
          aiGenerated: true,
          readOnly: true,
          generatedAt: new Date().toISOString(),
        },
      });
    })
  );

  return router;
}
