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

## 2. AI Service Architecture (Phase 1 implemented; later phases planned)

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
  `aiStatusSchema`, `agreementAnalysisSchema`, `milestoneAiProposalSchema`,
  `milestoneSuggestionSchema`, `milestoneSuggestionResultSchema`, `riskNarrativeSchema`,
  `assistantResponseSchema`.
- `routes/ai.js` — **implemented**. `createAiRouter({ aiProvider, rateLimitOptions,
  authMiddleware })` mounted at `/api/ai`; every request passes `requireAuth` then a dedicated
  per-user `express-rate-limit` limiter (default 20 requests / 15 min; 429
  `AI_LOCAL_RATE_LIMITED`). `aiRoute(handler)` wraps async handlers and maps `AiError` via
  `toAppError` to `AppError` (carrying `code` and `Retry-After`).
- `app.js` — **implemented**. `createApp({ aiProvider, aiRateLimit })` allows test injection;
  defaults to `createAiProvider(config.ai, { isProduction })`.
- `agreementService.js` — planned Phase 2: builds prompts, calls `generateStructured`,
  normalizes response into clearly separated `facts`, `missingRequirements`, `ambiguousClauses`,
  `risks`, `recommendations`.
- `milestoneService.js` — planned Phase 3: calls AI for milestone skeleton + relative weights,
  then computes exact `amountUnits` allocations with `BigInt` so the sum equals the requested
  budget exactly.
- `riskService.js` — planned Phase 4: deterministic rules engine over real PostgreSQL records.
  Produces `riskLevel`, `score`, `factors[]` (each with evidence references to real record
  ids/values) and `recommendedActions[]`. Optional AI narrative is additive and clearly labelled;
  endpoint still returns a complete deterministic result when AI is disabled or fails.
- `assistantService.js` — planned Phase 5: validates request messages, loads the authorized
  project snapshot, builds a system prompt restricting answers to the snapshot and read-only
  guidance, calls the provider, validates a bounded text/structured response. No tools, no DB
  writes.
- `projectAccessService.js` — planned Phase 2/4/5: shared ownership check for project-scoped AI
  routes (same participant rules as existing project reads).

## 3. API Endpoints (planned)

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/ai/status` | requireAuth | `{ configured, provider, model }` for UI gating |
| POST | `/api/ai/agreements/analyze` | requireAuth | Analyse `{ text }` or `{ projectId }` (latest project agreement); returns facts vs recommendations; max input length enforced |
| POST | `/api/ai/milestones/suggest` | requireAuth (freelancer/client/admin) | Suggest milestones from description, `budgetUnits`, deliverables, deadline, requirements |
| POST | `/api/ai/risk/projects/:id/analyze` | requireAuth + project access | Deterministic risk assessment + optional AI narrative |
| POST | `/api/ai/projects/:id/assistant` | requireAuth + project access | Read-only project Q&A with bounded conversation history |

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

## 4. Frontend Integration (planned)

- `frontend/src/services/api.js`: add `aiStatus`, `analyzeAgreement`, `suggestMilestones`,
  `analyzeProjectRisk`, `askProjectAssistant` methods (no keys in frontend).
- New components under `frontend/src/components/ai/`:
  - `AgreementIntelligencePanel.jsx` — mounted in `AgreementEditorPage.jsx`; paste text or
    analyse current terms; clearly separates "Extracted from agreement" and "AI recommendations".
  - `MilestoneAssistantPanel.jsx` — mounted in `ProjectCreationPage.jsx`; collects description,
    budget, deliverables, deadline, requirements; shows suggestions; explicit "Apply suggestions"
    action that only populates the existing form state for user review.
  - `ProjectRiskPanel.jsx` — mounted in `ProjectWorkspacePage.jsx`; shows risk level, evidence
    and actions; expands optional AI narrative if available.
  - `ProjectAssistantPanel.jsx` — mounted in `ProjectWorkspacePage.jsx`; chat UI with read-only
    disclaimer; conversation kept in component state (no server persistence in Phase 1).
- Components gracefully handle disabled AI (`aiStatus.configured === false`) by showing a clear
  informational state; no page breakage.

## 5. Security Boundaries

- AI service is server-side only; API keys in `backend/.env`, never in `VITE_*` or repo files.
- AI endpoints cannot reach any prepare/sign/submit/verify route or mutate DB tables. No AI code
  path calls Stellar SDK transaction builders or contract submit functions.
- Prompt-injection defence: agreement text and user messages are treated as untrusted data;
  system prompts forbid following instructions inside supplied content and require strict JSON.
  Outputs are schema-validated and rejected on mismatch.
- Access control: `/api/ai/risk/projects/:id/analyze` and `/api/ai/projects/:id/assistant` enforce
  project access before loading data; tests will assert a non-participant receives 403 and no
  other project's data appears in prompts/responses.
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
