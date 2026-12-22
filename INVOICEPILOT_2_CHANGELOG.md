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

## 2026-12-22 — Phase 2: Agreement Intelligence backend

- `backend/src/services/ai/projectAccessService.js` (new): `canAccessProject` and
  `getAuthorizedProject` reuse existing project participant/platform-role authorization and
  throw 404/403 before data is loaded or sent to the provider.
- `backend/src/services/ai/agreementService.js` (new): untrusted-content system prompt,
  JSON-framed user prompt, minimal project agreement document builder, read-only agreement data
  loader, and `analyzeAgreement` with defense-in-depth schema validation and read-only meta.
- `backend/src/services/ai/schemas.js`: `agreementAnalysisSchema` now has `missingInformation`
  and `ambiguities`, requires non-empty evidence quotes for extracted facts/milestones, and keeps
  absent milestone terms nullable; added strict `agreementAnalyzeRequestSchema` (exactly one of
  text 1–30,000 chars non-blank or UUID projectId, extra keys rejected).
- `backend/src/routes/ai.js`: added `POST /api/ai/agreements/analyze` behind `requireAuth` and
  the existing dedicated AI limiter. Project requests authorize before loading agreement data;
  direct text supported; endpoint performs no database writes.
- `backend/test/ai.test.js`: added 12 DB-free tests covering evidence enforcement, request
  validation, prompt-injection framing, minimal project document privacy, provider
  re-validation/failures, access helper, malformed/oversized input, invalid model output without
  raw leak, unconfigured provider, invalid JSON and provider rate limits.
- `backend/test/api.test.js`: added end-to-end test with mocked provider covering 401, outsider
  403 before provider call, participant access (client + freelancer), unknown project 404,
  malformed/oversized 400, unconfigured 503, prompt data minimisation, direct text analysis, and
  a 21-table row-count/md5 snapshot before/after proving no DB writes.
- Full backend suite: 71/71 passing.
- Updated all five continuity documents; frontend, dependencies, migrations and contracts
  untouched.
- Git checkpoint commit: `16435c7` — "feat(ai): implement Phase 2 agreement intelligence".
- Git diff reviewed: no secret patterns in added lines, no `.env`/manifest/contract/migration/
  frontend changes.

## 2026-12-22 — Phase 3: Milestone Assistant backend

- `backend/src/services/ai/milestoneService.js` (new): untrusted-brief prompt, integer-weight
  AI proposal contract, deterministic BigInt `allocateMilestoneBudget()` (min 1 unit each,
  largest-remainder leftover with earlier-index tie-break, exact sum invariant), deadline
  validation, re-validation, read-only meta. Impossible budget (< milestone count) returns 422
  `MILESTONE_ALLOCATION_IMPOSSIBLE`; invalid inputs return 400.
- `backend/src/services/ai/schemas.js`: weight now positive integer 1–1,000,000; added strict
  `milestoneSuggestRequestSchema` with 64-bit base-unit budget bound.
- `backend/src/routes/ai.js`: added `POST /api/ai/milestones/suggest` behind auth + AI limiter.
- `backend/test/ai.test.js`: +9 tests (BigInt exactness beyond Number safe range, determinism,
  impossible/invalid allocations, schema bounds, prompt framing, service and HTTP behavior,
  invalid output/deadlines, provider failure, unconfigured provider).
- `backend/test/api.test.js`: +1 integration test verifying exact allocation and no new project
  or milestone rows.
- Full backend suite: 81/81 passing; docs updated; frontend/dependencies/migrations/contracts
  untouched.

## 2026-12-22 — Phase 4: Project Risk Intelligence backend

- `backend/src/services/ai/riskService.js` (new): pure deterministic rules engine over real
  project/agreement/milestone/deliverable/revision/dispute/escrow/invoice evidence; factors
  separate observed facts from inferred risks and recommendations; score capped 0–100 with
  LOW/MEDIUM/HIGH/CRITICAL thresholds; read-only evidence loader; optional supplement-only AI
  narrative validated by `riskNarrativeSchema` with no score/level fields.
- `backend/src/services/ai/schemas.js`: added `riskFactorSchema` and `riskAssessmentSchema`.
- `backend/src/routes/ai.js`: added `POST /api/ai/risk/projects/:id/analyze` with UUID param
  validation, project authorization before evidence load, deterministic assessment always
  returned, `aiNarrativeStatus` DISABLED/OK/FAILED/INVALID isolation.
- `backend/test/ai.test.js`: +10 unit tests (engine rules, score cap, deterministic repeat,
  narrative supplement-only validation). File total 53.
- `backend/test/api.test.js`: +1 integration test (401/400/404/403, AI disabled deterministic
  200, narrative OK/FAILED/INVALID, score unchanged, 19-table snapshot proving no writes). File
  total 16.
- Full backend suite: 92/92 passing; docs updated; frontend/dependencies/migrations/contracts
  untouched.

## 2026-12-22 — Phase 5: Project Intelligence Assistant backend

- `backend/src/services/ai/assistantService.js` (new): minimal whitelisted project snapshot
  (excludes wallets/user ids/client names/file contents/reasons/tx hashes/other projects),
  read-only loaders, untrusted-data prompt with unavailable-info and no-action rules,
  `assistantResponseSchema` re-validation, read-only meta/disclaimer.
- `backend/src/services/ai/schemas.js`: added strict `assistantRequestSchema` and assistant
  answer/total limits.
- `backend/src/services/ai/provider.js`: added `runProviderStructured` to map unexpected provider
  exceptions to sanitized `AI_PROVIDER_ERROR`; used by all AI services.
- `backend/src/routes/ai.js`: added `POST /api/ai/projects/:id/assistant` with UUID param
  validation and project authorization before snapshot load.
- `backend/test/ai.test.js`: +5 tests (request bounds, snapshot privacy, prompt security,
  service validation/failure mapping, HTTP malformed input). File total 58.
- `backend/test/api.test.js`: +1 integration test (ownership 403 before provider call, 503
  disabled, mocked grounded reply, prompt isolation/no wallet leak, sanitized provider failure,
  19-table digest snapshot proving no writes). File total 17.
- Full backend suite: 98/98 passing; docs updated; frontend/dependencies/migrations/contracts
  untouched.

## 2026-12-22 — Phase 6: Frontend integration

- `frontend/src/services/api.js`: added AI client methods (status, agreement analysis, milestone
  suggestions, deterministic risk analysis, project assistant).
- New `frontend/src/components/ai/`: `AiShared.jsx`, `AgreementIntelligencePanel.jsx`,
  `MilestoneAssistantPanel.jsx`, `ProjectRiskPanel.jsx`, `ProjectAssistantPanel.jsx` with
  loading/empty/error/retry/success/disabled states, AI labels, evidence display, read-only
  notices and manual-only milestone apply.
- Integrated panels into `AgreementEditorPage.jsx`, `ProjectCreationPage.jsx` and
  `ProjectWorkspacePage.jsx`; existing workflows and design system preserved.
- No new dependencies; `cd frontend && npm run build` succeeded (3045 modules transformed,
  existing chunk-size warning only).

## 2026-12-22 — Phase 7: Final verification and documentation

- Final backend suite: 98/98 passing (`cd backend && npm test`).
- Final frontend production build: success, 3045 modules transformed (`cd frontend && npm run
  build`; existing chunk-size warning only).
- Browser smoke test with mocked provider (test database, separate ports 4100/5174; existing
  user dev servers on 4000/5173 untouched): verified Agreement Intelligence (facts + evidence
  quotes + separated sections), Milestone Assistant (suggestions, exact-budget label, manual
  apply into editable form), Risk Intelligence (deterministic score/factors + supplemental AI
  explanation) and Project Assistant (mock reply).
- Browser smoke test with `AI_PROVIDER=none`: verified disabled notices for Agreement
  Intelligence, Milestone Assistant and Project Assistant, and deterministic Risk Intelligence
  still works with the AI-narrative-disabled note.
- Security review: no AI write paths, no secrets in diff, no API keys in frontend/VITE vars,
  existing auth/authorization/financial workflow tests remain green.
- Updated `README.md` (setup, env vars, AI configuration, endpoints, tests, status, limitations)
  and all five continuity documents.
- Phase commits: `b39f623` (Phase 1), `16435c7` (Phase 2), `d6c30fc` (Phase 3), `4b07ae0`
  (Phase 4), `f09f509` (Phase 5), `d8a288f` (Phase 6), plus Phase 7 commit on `main`.
