# InvoicePilot 2.0 — Architecture

## 1. Existing System (unchanged foundation)

```text
React + Vite frontend  <-- REST + Bearer session JWT -->  Express backend  <-- SQL -->  PostgreSQL
        |                                                     |
        | wallet signs XDR                                    | verifies tx + contract state
        v                                                     v
Stellar wallets (Freighter / dev signer)            Stellar Testnet RPC/Horizon + Soroban escrow
```

Key existing pieces reused:
- `backend/src/middleware/auth.js`: `requireAuth` re-reads user + session from PostgreSQL;
  `requireRole` for role gates.
- Project participant rule (in `routes/projects.js`): participant if `freelancer_id = user.id` OR
  `client_id = user.id` OR `client_wallet_address = user.wallet_address`; `resolver`/`admin` also
  allowed to read projects. AI project routes will reuse this rule for access decisions.
- `hydrateProject()` in `routes/projects.js` loads agreements, milestones, escrow, deliverables,
  submission files, revisions and deadline extensions. AI risk/assistant services will query the
  same tables directly and build a minimal snapshot; they will not mutate anything.
- Existing tests: `node --test test/*.test.js` (Node built-in test runner), test DB
  `invoicepilot_test`, all migrations applied in `test.before`.
- Existing `AppError` / `validateBody` (Zod) error conventions, global and route-level rate
  limiting with `express-rate-limit`, and API client wrapper in `frontend/src/services/api.js`.

## 2. AI Service Architecture (Phases 1–2 implemented; later phases planned)

New directory `backend/src/services/ai/`:

- `provider.js` — **implemented**. `createAiProvider(aiConfig, { fetchImpl, isProduction })`:
  - `getStatus()` -> `{ configured, provider, model }` (never exposes keys/base URL; used by
    `GET /api/ai/status` with strict `aiStatusSchema` validation).
  - `generateStructured({ system, user, schema, maxTokens })` — calls configured provider,
    extracts JSON (fenced or raw), validates with Zod (strips unknown fields), returns typed
    data or throws sanitized `AiError` codes:
    `AI_NOT_CONFIGURED` (503), `AI_PROVIDER_ERROR` (502), `AI_RATE_LIMITED` (429 with optional
    `Retry-After`), `AI_TIMEOUT` (504), `AI_INVALID_RESPONSE` (502, details contain issue paths
    and codes only — never raw model content).
  - Supports `openai-compatible` (`POST {base}/chat/completions`) and `anthropic`
    (`POST {base}/v1/messages`); default disabled (`none`). Base URL must be HTTPS except
    loopback HTTP in non-production; embedded credentials rejected.
  - Timeout via `AbortController`; no retries; response size cap; provider HTTP error bodies,
    keys and prompts are never included in errors or logs.
- `schemas.js` — **implemented**. `AI_LIMITS` plus Zod contracts:
  `aiStatusSchema`, `agreementAnalyzeRequestSchema`, `agreementAnalysisSchema`,
  `milestoneAiProposalSchema`, `milestoneSuggestRequestSchema`,
  `milestoneSuggestionSchema`, `milestoneSuggestionResultSchema`, `riskNarrativeSchema`,
  `riskFactorSchema`, `riskAssessmentSchema`, `assistantResponseSchema`,
  `assistantRequestSchema`.
  `agreementAnalysisSchema` separates `facts` (each fact and milestone requires a non-empty
  `evidence` quote; absent milestone terms stay null), `missingInformation`, `ambiguities`,
  `risks` and `recommendations`; unknown model fields are stripped.
- `routes/ai.js` — **implemented**. `createAiRouter({ aiProvider, rateLimitOptions,
  authMiddleware })` mounted at `/api/ai`; every request passes `requireAuth` then a dedicated
  per-user `express-rate-limit` limiter (default 20 requests / 15 min; 429
  `AI_LOCAL_RATE_LIMITED`). `aiRoute(handler)` wraps async handlers and maps `AiError` via
  `toAppError` to `AppError` (carrying `code` and `Retry-After`).
- `app.js` — **implemented**. `createApp({ aiProvider, aiRateLimit })` allows test injection;
  defaults to `createAiProvider(config.ai, { isProduction })`.
- `agreementService.js` — **implemented (Phase 2)**.
  - `AGREEMENT_SYSTEM_PROMPT` treats all agreement content as untrusted data, forbids following
    embedded instructions, forbids inventing missing terms, requires verbatim evidence quotes,
    and separates extracted facts from AI recommendations.
  - `buildAgreementUserPrompt()` JSON-frames direct text or the built project document under an
    `UNTRUSTED_AGREEMENT_DATA` marker; requires exactly one input.
  - `buildProjectAgreementDocument()` builds a minimal deterministic document from real project,
    latest agreement and milestone rows. It excludes wallet addresses, user ids, file contents
    and other projects.
  - `loadProjectAgreementData()` runs read-only SELECTs for the latest agreement version and
    milestones.
  - `analyzeAgreement()` calls `generateStructured` with `agreementAnalysisSchema`, re-validates
    the response even for injected providers, and returns `{ analysis, meta }` where `meta`
    contains `source` ("text" | "project"), `projectId`, `agreementVersion`, `aiGenerated: true`,
    `readOnly: true`, `generatedAt` and `disclaimer`. No database writes.
- `milestoneService.js` — **implemented (Phase 3)**. `suggestMilestones()` asks the model for
  titles/descriptions/acceptance criteria/integer relative weights/due dates (no money amounts),
  validates deadlines (future, ordered, <= expected completion), computes exact base-unit
  allocations with `allocateMilestoneBudget()` in BigInt only (minimum 1 unit each; largest-
  remainder distribution with earlier-index tie-break; impossible budget < count -> 422
  `MILESTONE_ALLOCATION_IMPOSSIBLE`), and returns `{ suggestions, meta }` with
  `readOnly: true` and `persisted: false`. No DB access or writes.
- `riskService.js` — **implemented (Phase 4)**. Pure deterministic `evaluateProjectRisk`
  computes explainable factors with `observedFacts`, `inferredRisk`, `recommendation`,
  `scoreImpact`, `severity` and `category` over real agreement/milestone/deliverable/revision/
  dispute/escrow/invoice records (score capped 0–100; thresholds LOW/MEDIUM/HIGH/CRITICAL;
  deterministic sort). `loadProjectRiskEvidence` uses read-only SELECTs.
  `generateRiskNarrative()` is supplement-only with `riskNarrativeSchema` (no score/level fields)
  and provider failures never fail or alter the deterministic assessment.
- `assistantService.js` — **implemented (Phase 5)**. `buildProjectAssistantSnapshot` whitelists
  minimal project/agreement/milestone/escrow/dispute data (no wallets, user ids, client names,
  file contents, tx hashes or cross-project data); `loadProjectAssistantData` runs read-only
  SELECTs; `PROJECT_ASSISTANT_SYSTEM_PROMPT` treats snapshot and conversation as untrusted data,
  instructs the model to state missing information and forbids actions; validated with
  `assistantResponseSchema`; returns `{ answer, suggestedNextSteps, needsClarification, meta }`
  with read-only meta and disclaimer. No tools or DB writes.
- `projectAccessService.js` — **implemented (Phase 2)**. `getAuthorizedProject(projectId, user)`
  loads the project row and enforces the same rule as existing project reads: freelancer,
  linked client user, client wallet address, or resolver/admin role; otherwise 403 (404 if the
  project does not exist). Called before loading agreement data or invoking the provider.

## 3. API Endpoints (Phase 1–2 implemented; later phases planned)

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/ai/status` | requireAuth | `{ configured, provider, model }` for UI gating |
| POST | `/api/ai/agreements/analyze` | requireAuth (projectId additionally requires project access) | Analyse `{ text }` or `{ projectId }` (latest project agreement). Strict body schema: exactly one input, text 1–30,000 chars non-blank, projectId UUID, no extra keys. Returns `{ analysis: { summary, facts, missingInformation, ambiguities, risks, recommendations }, meta: { source, projectId, agreementVersion, aiGenerated, readOnly, generatedAt, disclaimer } }`. Facts require supporting evidence quotes. No DB writes. |
| POST | `/api/ai/milestones/suggest` | requireAuth | Strict body: `projectDescription` (10–5000), `deliverables` array (1–20), positive 64-bit `budgetUnits` base-unit string, `assetCode` (`USDC`/`XLM`), future `expectedCompletionDate` ISO, optional `clientRequirements` (<=3000). Returns `{ suggestions: { budgetUnits, sumUnits, assetCode, milestones[{title, description, acceptanceCriteria, amountUnits, dueAt}], assumptions }, meta: { aiGenerated, readOnly, persisted:false, generatedAt, disclaimer } }`. `sumUnits === budgetUnits` exactly; each amount > 0. Read-only; nothing persisted. |
| POST | `/api/ai/risk/projects/:id/analyze` | requireAuth + project access | Deterministic risk assessment from real records, optional supplement-only AI narrative. Returns `{ assessment: { projectId, generatedAt, engineVersion, riskLevel, score, summary, factors[{code, category, severity, scoreImpact, title, observedFacts[], inferredRisk, recommendation}], recommendedActions[] }, aiNarrative: null | { summary, prioritizedActions[] }, meta: { engine, readOnly:true, aiNarrativeUsed, aiNarrativeStatus: 'DISABLED'|'OK'|'FAILED'|'INVALID', disclaimer } }`. Works with AI disabled/failing; no DB writes. |
| POST | `/api/ai/projects/:id/assistant` | requireAuth + project access | Read-only project Q&A. Strict body `{ messages: [{role:'user'|'assistant', content}] }` (1–10 messages, last must be user, user <=4000 chars, assistant <=8000, total <=30000). Server sends only a minimal authorized snapshot for that project. Returns `{ answer, suggestedNextSteps[], needsClarification, meta: { source:'project', projectId, aiGenerated:true, readOnly:true, generatedAt, disclaimer } }`. AI_NOT_CONFIGURED 503 when disabled; errors sanitized. No DB writes. |

Request validation: Zod body schemas, string length caps (agreement text <= 30,000 chars,
assistant question <= 4,000 chars, history <= 10 messages), `budgetUnits` integer base unit
string > 0, dates ISO with ordering checks, milestone count bounded (1–20).

Error behaviour (implemented Phase 1):
- AI not configured -> `503 { error, code: 'AI_NOT_CONFIGURED' }` (frontend shows disabled state).
- Provider timeout -> `504 { code: 'AI_TIMEOUT' }`; provider error/auth -> `502 { code:
  'AI_PROVIDER_ERROR' }`; provider rate limit -> `429 { code: 'AI_RATE_LIMITED' }` with
  `Retry-After` when provider supplies it; local AI limiter -> `429 { code:
  'AI_LOCAL_RATE_LIMITED' }`. Messages are sanitized; core app workflows are unaffected.
- Invalid model JSON/shape -> `502 { code: 'AI_INVALID_RESPONSE' }`; never returns raw model
  text. Schema issue details include `{ path, code }` only.
- `GET /api/ai/status` parses provider status through strict `aiStatusSchema`; an invalid status
  returns `500 { error: 'AI status is unavailable' }` and cannot leak extra fields.

## 4. Frontend Integration (implemented Phase 6)

- `frontend/src/services/api.js`: added `aiStatus`, `analyzeAgreement`, `suggestMilestones`,
  `analyzeProjectRisk`, `askProjectAssistant` methods (no keys in frontend).
- New shared helpers under `frontend/src/components/ai/AiShared.jsx`: `useAiStatus`,
  `getAiRequestError`, `AiBadge`, `AiNotice`, `AiSpinner`, `RetryButton`, `AiDisabledNotice`.
- New components under `frontend/src/components/ai/`:
  - `AgreementIntelligencePanel.jsx` — mounted in `AgreementEditorPage.jsx`; analyse project
    agreement or pasted text; separates extracted facts (with quote evidence), missing
    information, ambiguities, risks and AI recommendations; no agreement action.
  - `MilestoneAssistantPanel.jsx` — mounted in `ProjectCreationPage.jsx`; brief inputs,
    assumptions, exact budget-balanced suggestions; explicit "Apply suggestions to form" only
    copies into existing editable milestone fields; user still submits the normal form.
  - `ProjectRiskPanel.jsx` — mounted in `ProjectWorkspacePage.jsx`; deterministic risk level/
    score, observed facts vs inferred risks vs recommendations, optional supplemental AI
    explanation label; works when AI is disabled.
  - `ProjectAssistantPanel.jsx` — mounted in `ProjectWorkspacePage.jsx`; multi-turn read-only
    chat with quick prompts, suggested next steps, loading/error/retry/disabled states, and
    read-only disclaimers; no persistence.
- Components check `/api/ai/status` and show clear disabled notices when `AI_PROVIDER=none`. All
  panels show loading, empty, error/retry and success states and label AI-generated content.

## 5. Security Boundaries

- AI service is server-side only; API keys in `backend/.env`, never in `VITE_*` or repo files.
- AI endpoints cannot reach any prepare/sign/submit/verify route or mutate DB tables. No AI code
  path calls Stellar SDK transaction builders or contract submit functions.
- Prompt-injection defence: agreement text and user messages are treated as untrusted data;
  system prompts forbid following instructions inside supplied content and require strict JSON.
  Outputs are schema-validated and rejected on mismatch.
- Access control: Phase 2 `/api/ai/agreements/analyze` with `projectId` authorizes via
  `projectAccessService` before loading agreement data or calling the provider. Phase 4/5
  project routes must use the same service. Tests assert a non-participant receives 403 and the
  provider is not called, and no other project's data or wallet addresses appear in prompts.
- Agreement-specific controls (Phase 2): all agreement text and project records are wrapped as
  JSON under an explicit untrusted-data marker; system prompt forbids following embedded
  instructions; extracted facts require non-empty evidence quotes; missing milestone terms remain
  null; strict input caps (one of text <= 30,000 chars or authorized projectId); read-only
  endpoint verified by DB snapshot test across 21 tables.
- Data minimisation: project snapshots include titles, statuses, amounts, dates, terms, revision
  counts, submission metadata and dispute status. Wallet addresses are omitted/truncated where
  not needed; no file contents, auth tokens, session ids or other projects are sent.
- Logging avoids API keys and full prompt/response payloads; errors are sanitized.
- Dedicated rate limit on `/api/ai` in addition to existing 500/15min global limiter.
- Provider base URL must be HTTPS (localhost HTTP allowed only for local providers in dev).

## 6. Provider Configuration

Environment variables (backend only):
- `AI_PROVIDER` — `none` (default) | `openai-compatible` | `anthropic`
- `AI_API_KEY` — provider API key (never committed)
- `AI_MODEL` — model identifier
- `AI_BASE_URL` — optional provider base URL override
- `AI_TIMEOUT_MS` — default 20000
- `AI_MAX_OUTPUT_TOKENS` — default 2000
- `AI_RATE_LIMIT_PER_15_MIN` — default 20 per user

The application runs identically with `AI_PROVIDER=none`; only AI panels show a disabled notice.

## 7. Database Changes

- Phase 1–6: none planned. No new tables or columns are required.
- All AI endpoints are stateless; risk analysis reads existing tables; milestone suggestions are
  applied via existing project/job creation endpoints after explicit user action.
- If audit persistence of AI runs is later desired, add an idempotent migration `005_*` only after
  approval.

## 8. Non-Goals / Explicit Constraints

- No Soroban contract changes.
- No changes to existing escrow/signing/verification/idempotency flows.
- No automatic acceptance of agreements, milestones, disputes or payments by AI.
- No Testnet/Mainnet transactions during automated tests or AI feature implementation.
