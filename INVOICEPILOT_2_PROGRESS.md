# InvoicePilot 2.0 — Progress

## Current State (2026-12-22)

Phase 1 (AI service core) is COMPLETE and verified on the working tree. Phase 2 (Agreement
Intelligence endpoint) has NOT been started and requires explicit user approval.

- Git: branch `main`. Phase 1 code commit `b39f623` ("feat(ai): implement Phase 1 AI service
  core"); continuity doc follow-up records the hash.
- Working tree: Phase 1 source/test files + continuity docs; no unrelated application changes.
- Backend test suite (actually executed after Phase 1):
  `cd backend && npm test` -> **58 tests, 58 pass, 0 fail** (baseline before Phase 1: 34/34).
- No new dependencies; package.json / package-lock.json / Cargo files untouched.
- No database migrations or schema changes; contracts untouched.
- No live Testnet/Mainnet transactions or paid AI calls performed.

## Completed Tasks

### Phase 0 — Inspection and planning (2026-12-22)
- [x] Read existing docs and inspected backend/frontend/contracts/migrations/scripts
- [x] Baseline test run 34/34
- [x] Created five continuity documents
- [x] User approved architecture and roadmap; authorized fixing suspicious `.env.example` line

### Phase 1 — AI service core (2026-12-22)
- [x] Replaced the suspicious `STELLAR_AUTH_SERVER_SECRET` value in `.env.example` with the
  existing safe placeholder (value never printed/copied/committed; file restored to placeholder
  and AI env template section appended). `backend/.env` untouched. Recommend rotating the key
  if the removed value was genuine.
- [x] Added optional server-side AI config in `backend/src/config/env.js`
  (`AI_PROVIDER` default `none`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, bounded
  `AI_TIMEOUT_MS=20000`, `AI_MAX_OUTPUT_TOKENS=2000`, `AI_RATE_LIMIT_PER_15_MIN=20`).
- [x] Added `backend/src/services/ai/schemas.js` with shared limits and Zod schemas for AI status,
  Agreement Intelligence, Milestone Assistant proposal/result (exact budget sum refinement),
  risk narrative, and assistant response.
- [x] Added `backend/src/services/ai/provider.js`:
  - `none` default, `openai-compatible` and `anthropic` adapters using native fetch
  - AbortController timeout, no retries, max response size guard
  - JSON extraction (fenced or raw) + Zod validation (unknown fields stripped)
  - sanitized `AiError` codes: `AI_NOT_CONFIGURED`, `AI_PROVIDER_ERROR`, `AI_RATE_LIMITED`,
    `AI_TIMEOUT`, `AI_INVALID_RESPONSE`
  - Retry-After parsing; provider bodies/keys/prompts never included in errors
  - HTTPS base URL requirement (loopback HTTP allowed only in non-production), no embedded creds
- [x] Added `backend/src/routes/ai.js`:
  - `GET /api/ai/status` behind `requireAuth`, strict `aiStatusSchema` response parsing
  - dedicated per-user AI rate limiter (express-rate-limit) with `AI_LOCAL_RATE_LIMITED` 429
  - `toAppError` / `aiRoute` helpers for future read-only AI endpoints
- [x] Extended `AppError` / `errorHandler` to optionally carry `code` and `Retry-After` (backward
  compatible).
- [x] Dependency injection for testing: `createApp({ aiProvider, aiRateLimit })`,
  `createAiRouter({ aiProvider, rateLimitOptions, authMiddleware })`,
  `createAiProvider(config, { fetchImpl, isProduction })`.
- [x] Added `backend/test/ai.test.js` (22 tests) and 2 AI config tests in
  `backend/test/env-validation.test.js`, all with mocked providers (no external calls).
- [x] Updated all five continuity documents and `.env.example`.

## Current Task

Phase 1 finished; stopped as instructed. No task in progress.

## Incomplete Tasks

- [ ] Phase 2: Agreement Intelligence endpoint (`POST /api/ai/agreements/analyze`) + tests
- [ ] Phase 3: Milestone Assistant endpoint (`POST /api/ai/milestones/suggest`) + exact BigInt
  allocation + tests
- [ ] Phase 4: Project Risk Intelligence deterministic engine + endpoint + tests
- [ ] Phase 5: Project Intelligence Assistant read-only endpoint + ownership/isolation tests
- [ ] Phase 6: Frontend integration (API client + 4 AI panels in existing pages)
- [ ] Phase 7: Full verification, frontend build, update existing project docs, final checkpoints

## Files Changed for InvoicePilot 2.0

New:
- `backend/src/services/ai/schemas.js`
- `backend/src/services/ai/provider.js`
- `backend/src/routes/ai.js`
- `backend/test/ai.test.js`
- `INVOICEPILOT_2_ROADMAP.md`
- `INVOICEPILOT_2_PROGRESS.md`
- `INVOICEPILOT_2_ARCHITECTURE.md`
- `INVOICEPILOT_2_HANDOFF.md`
- `INVOICEPILOT_2_CHANGELOG.md`

Modified:
- `backend/src/config/env.js` (AI config block + bounded int helper)
- `backend/src/app.js` (mount `/api/ai`, DI options)
- `backend/src/middleware/errorHandler.js` (optional `code` + `Retry-After` on AppError)
- `backend/test/env-validation.test.js` (AI config tests)
- `.env.example` (secret placeholder restored; AI env template section added)

## Database Changes

- None.

## Tests and Actual Results

| Command | Result |
|---|---|
| `cd backend && npm test` (baseline before Phase 1) | 34/34 pass |
| `cd backend && node --test test/ai.test.js test/env-validation.test.js` | 33/33 pass (intermediate, before status-schema test) |
| `cd backend && npm test` (after Phase 1 + status-schema hardening) | **58/58 pass, 0 fail** (duration ~6.9s) |

Tests cover: disabled default, provider config validation (HTTPS/loopback/creds), status
secret non-exposure, OpenAI-compatible and Anthropic request shapes, fenced JSON parsing,
invalid JSON/shape/empty/truncated responses, 429 + Retry-After, 5xx/auth/network sanitization,
timeout abort, schema bounds/exact-budget-sum, auth requirement, per-user AI rate limiting,
injected-provider disabled status, leaky-status rejection, AppError code/Retry-After mapping.

## Known Issues / Security Notes

1. `.env.example` secret line: fixed. The removed value was a real-looking Stellar Ed25519 secret
   seed; it was never committed (HEAD had a placeholder), but rotation is advised if it was ever
   real or shared. Do not print or re-add it.
2. No AI provider is configured on this host (`AI_PROVIDER=none`); live AI calls intentionally
   untested. Automated tests use mocked providers only.
3. Existing project docs still say 19/19 tests and omit migration 004; fix in Phase 7.
4. Existing known limitations (from earlier report) remain unchanged: targeted jobs only, review
   window expiry cannot auto-dispute on-chain, local file storage, external wallet auth-entry
   signing for extensions only dev-verified.

## Next Task (awaiting approval)

Implement Phase 2 only: `POST /api/ai/agreements/analyze` using `agreementAnalysisSchema`,
input validation (text <= 30,000 chars or authorized projectId latest agreement), clear
facts-vs-recommendations response, authorized tests with mocked provider, then update docs and
re-run full suite. Do not start Phase 3 automatically.
