import { z } from 'zod';

/**
 * Shared Zod contracts for InvoicePilot 2.0 AI features.
 *
 * Input limits are enforced at the API boundary; response schemas are applied
 * to every model response before any data leaves the AI service. Zod's default
 * object behaviour strips unknown model fields, so unexpected extras are
 * discarded rather than forwarded to the frontend.
 */

export const AI_LIMITS = Object.freeze({
  agreementTextMaxChars: 30000,
  assistantQuestionMaxChars: 4000,
  assistantAnswerMaxChars: 8000,
  assistantMaxHistoryMessages: 10,
  assistantMaxTotalChars: 30000,
  milestoneDescriptionMaxChars: 5000,
  milestoneRequirementsMaxChars: 3000,
  milestoneDeliverablesMax: 20,
  maxMilestones: 20,
  maxShortItems: 20,
  maxEvidenceChars: 500,
  maxModelResponseChars: 200000,
});

const trimmedString = (min, max) => z.string().trim().min(min).max(max);

const optionalEvidence = z
  .string()
  .trim()
  .max(AI_LIMITS.maxEvidenceChars)
  .nullable()
  .optional();

// Extracted facts must cite a supporting quote from the source document.
const requiredEvidence = z
  .string()
  .trim()
  .min(1, 'Extracted facts require a supporting evidence quote')
  .max(AI_LIMITS.maxEvidenceChars);

const factItemSchema = z.object({
  statement: trimmedString(1, 600),
  evidence: requiredEvidence,
});

const isoDateTimeSchema = z.string().datetime({ offset: true });

const agreementTextInputSchema = z
  .string()
  .min(1, 'Agreement text is required')
  .max(
    AI_LIMITS.agreementTextMaxChars,
    `Agreement text must be at most ${AI_LIMITS.agreementTextMaxChars} characters`
  )
  .refine((value) => value.trim().length > 0, 'Agreement text must not be blank');

export const agreementAnalyzeRequestSchema = z
  .object({
    text: agreementTextInputSchema.optional(),
    projectId: z.string().uuid('projectId must be a valid UUID').optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const provided = [body.text !== undefined, body.projectId !== undefined].filter(Boolean).length;
    if (provided !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message: 'Provide exactly one of text or projectId',
      });
    }
  });

export const aiStatusSchema = z
  .object({
    configured: z.boolean(),
    provider: z.enum(['none', 'openai-compatible', 'anthropic', 'gemini']),
    model: z.string().nullable(),
  })
  .strict()
  .refine(
    (status) =>
      status.configured
        ? status.provider !== 'none' && typeof status.model === 'string'
        : status.provider === 'none' && status.model === null,
    { message: 'Inconsistent AI status' }
  );

// Phase 2: Agreement Intelligence. Facts (extracted from supplied text) and
// recommendations (AI suggestions) are separate fields by design.
export const agreementAnalysisSchema = z.object({
  summary: trimmedString(1, 2500),
  facts: z.object({
    mainTerms: z.array(factItemSchema).max(AI_LIMITS.maxShortItems).default([]),
    clientObligations: z.array(factItemSchema).max(AI_LIMITS.maxShortItems).default([]),
    freelancerObligations: z.array(factItemSchema).max(AI_LIMITS.maxShortItems).default([]),
    paymentTerms: z.array(factItemSchema).max(AI_LIMITS.maxShortItems).default([]),
    milestones: z
      .array(
        z.object({
          title: trimmedString(1, 200),
          amount: trimmedString(1, 120).nullable().optional(),
          deadline: trimmedString(1, 120).nullable().optional(),
          revisionLimit: trimmedString(1, 120).nullable().optional(),
          evidence: requiredEvidence,
        })
      )
      .max(AI_LIMITS.maxMilestones)
      .default([]),
    deadlines: z.array(factItemSchema).max(AI_LIMITS.maxShortItems).default([]),
    revisionLimits: z.array(factItemSchema).max(AI_LIMITS.maxShortItems).default([]),
  }),
  missingInformation: z
    .array(
      z.object({
        item: trimmedString(1, 300),
        whyItMatters: trimmedString(0, 600).default(''),
      })
    )
    .max(AI_LIMITS.maxShortItems)
    .default([]),
  ambiguities: z
    .array(
      z.object({
        clause: trimmedString(1, 500),
        explanation: trimmedString(1, 1000),
        questionToClarify: trimmedString(0, 500).default(''),
      })
    )
    .max(AI_LIMITS.maxShortItems)
    .default([]),
  risks: z
    .array(
      z.object({
        title: trimmedString(1, 200),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
        explanation: trimmedString(1, 1000),
        evidence: optionalEvidence,
      })
    )
    .max(AI_LIMITS.maxShortItems)
    .default([]),
  recommendations: z
    .array(
      z.object({
        title: trimmedString(1, 200),
        rationale: trimmedString(1, 1000),
        category: trimmedString(0, 80).default('general'),
      })
    )
    .max(AI_LIMITS.maxShortItems)
    .default([]),
});

// Phase 3: raw AI proposal uses relative integer weights only. The backend
// allocates exact BigInt base-unit amounts (see milestoneService) so the model
// never controls final money values and no floating-point math is used.
export const milestoneAiSuggestionSchema = z.object({
  title: trimmedString(2, 200),
  description: trimmedString(0, 1000).default(''),
  acceptanceCriteria: trimmedString(2, 2000),
  weight: z.number().int().positive().max(1_000_000),
  dueAt: isoDateTimeSchema,
});

export const milestoneAiProposalSchema = z.object({
  milestones: z
    .array(milestoneAiSuggestionSchema)
    .min(1)
    .max(AI_LIMITS.maxMilestones),
  assumptions: z.array(trimmedString(1, 500)).max(10).default([]),
});

const baseUnitPattern = /^\d+$/;
const MAX_BASE_UNIT_AMOUNT = 9223372036854775807n; // PostgreSQL signed BIGINT max
const isPositiveBaseUnit = (value) => baseUnitPattern.test(value) && BigInt(value) > 0n;
const isPositiveBaseUnitWithinBigInt =
  (value) =>
  baseUnitPattern.test(value) &&
  BigInt(value) > 0n &&
  BigInt(value) <= MAX_BASE_UNIT_AMOUNT;

const baseUnitString = z
  .string()
  .regex(baseUnitPattern, 'Expected an integer base-unit string');

export const milestoneSuggestRequestSchema = z
  .object({
    projectDescription: trimmedString(10, AI_LIMITS.milestoneDescriptionMaxChars),
    deliverables: z
      .array(trimmedString(1, 500))
      .min(1)
      .max(AI_LIMITS.milestoneDeliverablesMax),
    budgetUnits: baseUnitString.refine(isPositiveBaseUnitWithinBigInt, {
      message: 'budgetUnits must be a positive 64-bit integer base-unit string',
    }),
    assetCode: z.enum(['USDC', 'XLM']).default('USDC'),
    expectedCompletionDate: isoDateTimeSchema.refine(
      (value) => Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now(),
      { message: 'expectedCompletionDate must be a valid future date' }
    ),
    clientRequirements: trimmedString(0, AI_LIMITS.milestoneRequirementsMaxChars).default(''),
  })
  .strict();

export const milestoneSuggestionSchema = z.object({
  title: trimmedString(2, 200),
  description: trimmedString(0, 1000).default(''),
  acceptanceCriteria: trimmedString(2, 2000),
  amountUnits: baseUnitString.refine(isPositiveBaseUnit, {
    message: 'amountUnits must be positive',
  }),
  dueAt: isoDateTimeSchema,
});

export const milestoneSuggestionResultSchema = z
  .object({
    budgetUnits: baseUnitString.refine(isPositiveBaseUnit, {
      message: 'budgetUnits must be positive',
    }),
    sumUnits: baseUnitString,
    assetCode: z.enum(['USDC', 'XLM']),
    milestones: z
      .array(milestoneSuggestionSchema)
      .min(1)
      .max(AI_LIMITS.maxMilestones),
    assumptions: z.array(trimmedString(1, 500)).max(10).default([]),
  })
  .refine(
    (result) =>
      isPositiveBaseUnit(result.budgetUnits) &&
      baseUnitPattern.test(result.sumUnits) &&
      result.milestones.every((m) => baseUnitPattern.test(m.amountUnits)) &&
      result.milestones.reduce((sum, m) => sum + BigInt(m.amountUnits), 0n) ===
        BigInt(result.sumUnits) &&
      BigInt(result.sumUnits) === BigInt(result.budgetUnits),
    { message: 'Milestone amounts must add up to the project budget exactly' }
  );

// Phase 4: optional AI narrative layered on deterministic risk evidence.
export const riskNarrativeSchema = z.object({
  summary: trimmedString(1, 2500),
  prioritizedActions: z.array(trimmedString(1, 300)).max(8).default([]),
});

export const riskFactorSchema = z.object({
  code: trimmedString(2, 80),
  category: z.enum([
    'AGREEMENT',
    'PAYMENT',
    'MILESTONE',
    'DEADLINE',
    'SUBMISSION',
    'REVISION',
    'REVIEW',
    'DISPUTE',
    'INVOICE',
  ]),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  scoreImpact: z.number().int().min(1).max(100),
  title: trimmedString(2, 200),
  observedFacts: z.array(trimmedString(1, 500)).min(1).max(20),
  inferredRisk: trimmedString(1, 1000),
  recommendation: trimmedString(1, 800),
});

export const riskAssessmentSchema = z.object({
  projectId: z.string().uuid(),
  generatedAt: z.string().datetime({ offset: true }),
  engineVersion: trimmedString(1, 80),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  score: z.number().int().min(0).max(100),
  summary: trimmedString(1, 2000),
  factors: z.array(riskFactorSchema).max(30),
  recommendedActions: z.array(trimmedString(1, 800)).max(30),
});

// Phase 5: read-only project assistant reply.
export const assistantResponseSchema = z.object({
  answer: trimmedString(1, AI_LIMITS.assistantAnswerMaxChars),
  suggestedNextSteps: z.array(trimmedString(1, 300)).max(6).default([]),
  needsClarification: z.boolean().default(false),
});

const assistantUserMessageSchema = z
  .object({
    role: z.literal('user'),
    content: trimmedString(1, AI_LIMITS.assistantQuestionMaxChars),
  })
  .strict();

const assistantAssistantMessageSchema = z
  .object({
    role: z.literal('assistant'),
    content: trimmedString(1, AI_LIMITS.assistantAnswerMaxChars),
  })
  .strict();

export const assistantRequestSchema = z
  .object({
    messages: z
      .array(z.union([assistantUserMessageSchema, assistantAssistantMessageSchema]))
      .min(1)
      .max(AI_LIMITS.assistantMaxHistoryMessages),
  })
  .strict()
  .superRefine((body, ctx) => {
    const last = body.messages[body.messages.length - 1];
    if (!last || last.role !== 'user') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages'],
        message: 'The last message must be from the user',
      });
    }
    const totalChars = body.messages.reduce((sum, message) => sum + message.content.length, 0);
    if (totalChars > AI_LIMITS.assistantMaxTotalChars) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages'],
        message: `Conversation history must be at most ${AI_LIMITS.assistantMaxTotalChars} characters`,
      });
    }
  });

// Phase 6: Dispute Assistant schemas.
export const disputeSuggestionSchema = z.object({
  projectId: z.string().uuid('projectId must be a valid UUID'),
  milestoneId: z.string().uuid('milestoneId must be a valid UUID').optional(),
  disputeId: z.string().uuid('disputeId must be a valid UUID').optional(),
  context: z.string().trim().max(2000).default(''),
});

export const disputeResponseSchema = z.object({
  summary: trimmedString(1, 2000),
  ambiguities: z
    .array(z.object({ clause: trimmedString(1, 500), explanation: trimmedString(1, 1000) }))
    .max(10)
    .default([]),
  missingEvidence: z
    .array(z.object({ item: trimmedString(1, 300), evidence: requiredEvidence }))
    .max(10)
    .default([]),
  draftExplanation: trimmedString(1, 2000).optional(),
  suggestedNextSteps: z
    .array(trimmedString(1, 300)).max(6).default([]),
  needsClarification: z.boolean().default(false),
});

// Phase 7: Message Assistant schemas.
export const messageAssistantSchema = z.object({
  conversationId: z.string().uuid('conversationId must be a valid UUID').optional(),
  projectId: z.string().uuid('projectId must be a valid UUID').optional(),
  messageBody: z.string().trim().min(1).max(3000),
  action: z.enum(['draft', 'rewrite', 'summarize', 'improve']).default('draft'),
});

export const messageResponseSchema = z.object({
  draft: trimmedString(1, 2000),
  rewrite: trimmedString(1, 2000).optional(),
  summary: trimmedString(1, 1000).optional(),
  keyPoints: z.array(trimmedString(1, 200)).max(10).default([]),
  needsClarification: z.boolean().default(false),
});

export function buildDisputeAssistantPrompt({
  project,
  disputeData,
  context = '',
  milestoneId,
}) {
  const lines = [];

  lines.push("You are InvoicePilot's Dispute Assistant.");
  lines.push(
    'Help the user organize evidence, summarize disagreements, and draft',
    'professional dispute explanations. Never decide who wins a dispute -',
    'all suggestions require explicit user authorization and the existing',
    'Soroban dispute resolution flow remains authoritative.'
  );
  lines.push('');
  lines.push('PROJECT CONTEXT:');
  lines.push('- Project: ' + (project.title ?? 'Untitled'));
  lines.push('- Status: ' + (project.status ?? 'Unknown'));
  lines.push('- Asset: ' + (project.asset_code ?? 'Unknown'));
  lines.push('- Total Amount: ' + (project.total_amount_units ?? 'Unknown'));
  lines.push('- Deadline: ' + (project.deadline_at ?? 'No deadline'));
  lines.push('');
  lines.push('MILSTONE CONTEXT:');
  lines.push(
    milestoneId !== undefined
      ? '- Milestone Index: ' + milestoneId
      : '- No specific milestone'
  );
  lines.push('');
  lines.push('DISPUTE CONTEXT:');
  if (disputeData) {
    lines.push('- Dispute ID: ' + disputeData.id);
    lines.push(
      '- Milestone: ' +
        (disputeData.milestone_title || 'Unknown') +
        ' (index ' +
        (disputeData.milestone_index || '?') + ')'
    );
    lines.push(
      '- Disputed Amount: ' + disputeData.amount_units + ' base units'
    );
    lines.push('- Reason: ' + (disputeData.reason || 'Not specified'));
    lines.push(
      '- Current Milestone Status: ' + (disputeData.status || 'Unknown')
    );
  } else {
    lines.push('- No specific dispute selected');
  }
  lines.push('');
  lines.push('CONTEXT PROVIDED BY USER:');
  lines.push(context || '(no additional context)');
  lines.push('');
  lines.push(
    'TASK: Based on the above project and dispute context, provide:'
  );
  lines.push('1. A summary of the key points of disagreement');
  lines.push('2. Identifying any missing evidence or information gaps');
  lines.push(
    '3. A draft professional explanation of the dispute (for user review/approval only)'
  );
  lines.push('4. Suggested next steps the user can take within the InvoicePilot platform');
  lines.push('');
  lines.push('IMPORTANT RULES:');
  lines.push('- Never claim one party is right or wrong');
  lines.push('- Never suggest automatically releasing or refunding escrow funds');
  lines.push('- Never suggest bypassing the authorized dispute resolution flow');
  lines.push('- Clearly distinguish stored project facts from AI suggestions');
  lines.push('- If information is not in the project record, explicitly say it is unavailable');
  lines.push('- Return ONLY valid JSON matching the dispute response schema.');
  lines.push('');
  lines.push('JSON RESPONSE SHAPE:');
  lines.push('{');
  lines.push('  "summary": "..."');
  lines.push(
    '  "ambiguities": [{ "clause": "...", "explanation": "..." }]'
  );
  lines.push('  "missingEvidence": [{ "item": "...", "evidence": "..." }]');
  lines.push('  "draftExplanation": "..."');
  lines.push('  "suggestedNextSteps": ["..."]');
  lines.push('  "needsClarification": false');
  lines.push('}');
  lines.push('');
  lines.push(
    'Respond with valid JSON only. No markdown, no code fences, no prose outside the JSON.'
  );
  lines.push('');

  return lines.join('\n');
}

// Phase 2: Agreement Intelligence. Facts (extracted from supplied text) and
// recommendations (AI suggestions) are separate fields by design.
