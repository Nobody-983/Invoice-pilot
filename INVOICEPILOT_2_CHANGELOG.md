# InvoicePilot 2.0 — Changelog

All meaningful InvoicePilot 2.0 implementation changes, newest last.

## 2026-12-22 — Phase 0: Inspection and planning

- Read existing project docs: `README.md`, `PROJECT_ARCHITECTURE.md`, `PROJECT_PROGRESS.md`,
  `FINAL_IMPLEMENTATION_REPORT.md`.
- Inspected backend routes/services/middleware/tests, frontend pages/context/services,
  migrations 001–004, Soroban contract structure, scripts.
- Ran baseline backend test suite: 34/34 passing (existing docs' 19/19 count is stale).
- Identified `.env.example` working-tree modification containing what appeared to be a real
  Stellar secret seed; flagged for user decision (not committed, not modified at that time).
- Created the five `INVOICEPILOT_2_*.md` continuity docs and presented the plan.
- No application code, dependencies, database migrations, or contract changes made.

## 2026-12-22 — Phase 1: AI service core

- `.env.example`: replaced the suspicious `STELLAR_AUTH_SERVER_SECRET` value with the safe
  placeholder (value never printed/copied/committed); appended AI env template entries with
  `AI_PROVIDER=none` default and placeholder-only key/model/base URL; `backend/.env` untouched.
- `backend/src/config/env.js`: added `config.ai` (`provider`, `apiKey`, `model`, `baseUrl`,
  bounded `timeoutMs`, `maxOutputTokens`, `rateLimitPer15Min`); unknown providers and invalid
  numbers fall back to safe defaults without failing startup.
- `backend/src/services/ai/schemas.js`: added `AI_LIMITS`, `aiStatusSchema`,
  `agreementAnalysisSchema`, `milestoneAiProposalSchema`, `milestoneSuggestionSchema`,
  `milestoneSuggestionResultSchema`, `riskNarrativeSchema`, `assistantResponseSchema`.
- `backend/src/services/ai/provider.js`: added `createAiProvider` with `none` default,
  `openai-compatible` and `anthropic` adapters via native `fetch`; AbortController timeout;
  Retry-After parsing; strict URL validation; sanitized `AiError` codes; JSON extraction and
  Zod-validated structured responses; unknown fields stripped; provider bodies/keys never
  exposed in errors.
- `backend/src/routes/ai.js`: added `createAiRouter`, `aiRoute`, `toAppError`,
  `GET /api/ai/status` (requireAuth + strict status schema), and dedicated per-user AI rate
  limiter (`AI_LOCAL_RATE_LIMITED`).
- `backend/src/app.js`: mounted `/api/ai` and added optional `createApp({ aiProvider,
  aiRateLimit })` dependency injection for tests.
- `backend/src/middleware/errorHandler.js`: `AppError` accepts optional `code` and
  `retryAfterSeconds`; error responses include `code` and `Retry-After` when present
  (backward compatible).
- `backend/test/ai.test.js`: added 22 tests with mocked providers covering configuration,
  request shapes, structured validation, sanitization, rate limits, timeouts, schemas, auth,
  per-user limiter, DI, and error mapping.
- `backend/test/env-validation.test.js`: added 2 AI config parsing tests.
- Full backend suite: 58/58 passing.
- Updated all five continuity documents.
- Git checkpoint commit: `b39f623` — "feat(ai): implement Phase 1 AI service core".
- Git diff reviewed: no secret patterns in added lines, no `.env` files staged, no unrelated
  files changed.
