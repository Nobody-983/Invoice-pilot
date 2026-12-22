# InvoicePilot 2.0 — Progress

## Current State (2026-12-22)

Phase 6 (frontend integration) is COMPLETE and the production build passes. Phase 7 (final
verification/documentation) is next.

- Git: branch `main`; Phase 6 checkpoint commit records frontend changes.
- Backend test suite last executed after Phase 5: **98/98 pass, 0 fail** (unchanged backend in
  Phase 6; final re-run in Phase 7).
- Frontend production build executed after Phase 6:
  `cd frontend && npm run build` -> success, 3045 modules transformed (existing chunk-size
  warning only, no errors).
- No new dependencies; package.json / package-lock.json / Cargo files untouched.
- No database migrations or schema changes; contracts untouched; frontend untouched.
- No live Testnet/Mainnet transactions or paid AI calls performed.

## Completed Tasks

### Phase 0 — Inspection and planning (2026-12-22)
- [x] Read existing docs and inspected backend/frontend/contracts/migrations/scripts
- [x] Baseline test run 34/34
- [x] Created five continuity documents
- [x] User approved architecture and roadmap; authorized fixing suspicious `.env.example` line

### Phase 1 — AI service core (2026-12-22)
- [x] Replaced the suspicious `STELLAR_AUTH_SERVER_SECRET` value in `.env.example` with the safe
  placeholder (value never printed/copied/committed; `.env.example` + `.env` files untouched by
  Phase 2). Recommend rotating the key if the removed value was genuine.
- [x] Added optional server-side AI config in `backend/src/config/env.js`
  (`AI_PROVIDER` default `none`, bounded timeout/tokens/rate limits).
- [x] Added `backend/src/services/ai/schemas.js`, `provider.js`, `routes/ai.js`, DI hooks in
  `app.js`, optional `code` + `Retry-After` on `AppError`, and mocked-provider tests.
- [x] Committed Phase 1 (`b39f623`) and docs follow-up (`9ae05d1`).

### Phase 2 — Agreement Intelligence backend (2026-12-22)
- [x] Added `backend/src/services/ai/projectAccessService.js`:
  - `canAccessProject(project, user)` reuses existing project read rule: freelancer participant,
    linked client user, client wallet address, or resolver/admin role.
  - `getAuthorizedProject(projectId, user)` loads project and throws 404 / 403 before any project
    data reaches the AI provider.
- [x] Added `backend/src/services/ai/agreementService.js`:
  - `AGREEMENT_SYSTEM_PROMPT` (untrusted-content guard, extraction-only rules, no invention,
    required verbatim evidence quotes, facts vs recommendations separation, no accept/sign/save).
  - `buildAgreementUserPrompt()` wraps supplied text/project document in a JSON payload labelled
    UNTRUSTED_AGREEMENT_DATA and requires exactly one input.
  - `buildProjectAgreementDocument()` builds a minimal deterministic document from real project,
    latest agreement and milestone rows (no wallet addresses, user ids, file contents or other
    projects).
  - `loadProjectAgreementData()` performs read-only SELECTs for latest agreement + milestones.
  - `analyzeAgreement()` calls `generateStructured` with `agreementAnalysisSchema`, re-validates
    output as defense in depth, and returns `{ analysis, meta }` with source, projectId,
    agreementVersion, aiGenerated, readOnly, generatedAt and disclaimer.
- [x] Added `POST /api/ai/agreements/analyze` in `backend/src/routes/ai.js` (inside auth + dedicated
  AI limiter):
  - Body strict Zod schema: exactly one of `text` (1–30,000 chars, non-blank) or `projectId`
    (UUID); extra fields rejected; malformed/oversized inputs return 400 before provider call.
  - Project requests authorize first, then load latest agreement; 404 if none.
  - Direct text returns source "text"; project analysis returns source "project" + version.
  - No database writes.
- [x] Updated `backend/src/services/ai/schemas.js`:
  - `agreementAnalysisSchema` now uses `missingInformation`, `ambiguities`; extracted fact items
    and milestones require a non-empty `evidence` quote; milestone terms that are absent stay
    null/optional.
  - Added strict `agreementAnalyzeRequestSchema`.
- [x] Tests:
  - `backend/test/ai.test.js`: added 12 DB-free tests (schemas evidence enforcement, request
    validation, prompt-injection data framing, minimal project document, service meta and
    re-validation, provider error propagation, project access helper, HTTP validation, text
    success, invalid model output without raw leak, provider failures/unconfigured, invalid JSON
    and rate-limit mapping). Total 34 tests in file.
  - `backend/test/api.test.js`: added 1 end-to-end integration test with mocked provider covering
    unauthenticated 401, outsider 403 before provider call, participant (client + freelancer) 200,
    unknown project 404, unconfigured 503, malformed/oversized 400, project prompt data
    minimisation, text analysis, and a full DB snapshot (row count + md5 digest across 21 tables)
    before/after proving the endpoint writes nothing.
- [x] Updated all five continuity documents.

## Current Task

Phase 6 finished; Phase 7 (final verification + README/docs update) is next.

## Incomplete Tasks

- [ ] Phase 7: Full verification, frontend build, update existing project docs/README, final
  checkpoints.

### Phase 6 — Frontend integration (2026-12-22)
- [x] Added API client methods in `frontend/src/services/api.js`: `aiStatus`,
  `analyzeAgreement`, `suggestMilestones`, `analyzeProjectRisk`, `askProjectAssistant`.
- [x] Added shared AI UI primitives `frontend/src/components/ai/AiShared.jsx`:
  `useAiStatus`, `getAiRequestError`, `AiBadge`, `AiNotice`, `AiSpinner`, `RetryButton`,
  `AiDisabledNotice`.
- [x] Added four panels following existing design system:
  - `AgreementIntelligencePanel.jsx`: project-vs-paste mode, 30k char counter, loading/error/
    retry/empty/success, clearly separated Extracted facts (with quote evidence), Missing
    information, Ambiguities, Risks, and labeled AI recommendations; no accept/apply action.
  - `MilestoneAssistantPanel.jsx`: project brief inputs prefilled from form, client-side
    validation, loading/error/retry/empty/success, assumptions, exact budget check label,
    explicit manual "Apply suggestions to form" (copies to editable fields only, nothing
    submitted/saved), "Use current form values", clear control.
  - `ProjectRiskPanel.jsx`: deterministic analysis action, loading/error/retry/empty/success,
    risk level/score summary, observed facts vs inferred risk vs recommended actions per factor,
    optional clearly-labeled supplemental AI explanation, works with AI disabled.
  - `ProjectAssistantPanel.jsx`: AI availability gate, quick prompts, multi-turn chat state,
    loading/error/retry/disabled states, suggested next steps, read-only disclaimer.
- [x] Integrated into existing pages without redesign:
  - `AgreementEditorPage.jsx` -> AgreementIntelligencePanel
  - `ProjectCreationPage.jsx` -> MilestoneAssistantPanel + `applyMilestoneSuggestions`
  - `ProjectWorkspacePage.jsx` -> ProjectRiskPanel + ProjectAssistantPanel (responsive 2-col grid)
- [x] No new dependencies; existing deps only. Frontend production build passes.

### Phase 5 — Project Intelligence Assistant (2026-12-22)
- [x] Added `backend/src/services/ai/assistantService.js`
  - Minimal `buildProjectAssistantSnapshot` whitelist: project title/description/status/origin/
    asset/amount/deadline, latest agreement terms whitelist + acceptance dates, milestone
    status/amounts/dates/revision counts, escrow status/amounts/funded date, dispute statuses/
    amounts/dates/resolution. Excludes wallet addresses, user ids, client names, file contents,
    revision/dispute reasons, tx hashes and other projects.
  - Read-only `loadProjectAssistantData(projectId)` SELECTs.
  - `PROJECT_ASSISTANT_SYSTEM_PROMPT` + JSON-framed prompt treat snapshot and conversation as
    untrusted data; instruction to state when info is unavailable; explicit no-modify/no-action
    rules; `assistantResponseSchema` + re-validation; read-only meta/disclaimer.
- [x] Updated `backend/src/services/ai/schemas.js`: `assistantRequestSchema` strict messages
  (1–10, roles user/assistant, last must be user, user <=4000, assistant <=8000, total <=30000).
- [x] Added shared `runProviderStructured` in `provider.js` mapping unexpected provider exceptions
  to sanitized `AI_PROVIDER_ERROR`; used by agreement, milestone, risk narrative and assistant
  services.
- [x] Added `POST /api/ai/projects/:id/assistant` in `routes/ai.js`: UUID param validation,
  `getAuthorizedProject`, snapshot building, read-only answer, no DB writes.
- [x] Tests:
  - `backend/test/ai.test.js`: added 5 tests (request schema bounds, snapshot privacy whitelist,
    prompt injection framing + unavailable-info/no-action rules, service success/meta/extra-field
    stripping/invalid output/provider errors, HTTP invalid body/param validation without provider
    call). File total 58 tests.
  - `backend/test/api.test.js`: added integration test (401/400/404/403, unconfigured 503,
    mocked success with multi-turn history, prompt excludes other projects/wallets/client name,
    outsider 403 before provider call, provider failure 502 sanitized, invalid output 502 coded,
    19-table digest snapshot proving no DB writes). File total 17 tests.
- [x] Full backend suite: 98/98 passing.

### Phase 4 — Project Risk Intelligence (2026-12-22)
- [x] Added `backend/src/services/ai/riskService.js`
  - Pure deterministic `evaluateProjectRisk(evidence, { now })` using real records only:
    agreement missing/terms incomplete/payment conditions unclear/not finalized; payment not
    secured; overdue milestones; deadlines approaching/passed/after project deadline; missing
    submissions; revision allowance exceeded/repeated revisions/open revision requests; review
    window expired; approved-not-released; unresolved disputes + negotiation deadline passed;
    overdue invoices.
  - Each factor carries `observedFacts` (record-derived facts), `inferredRisk`, `recommendation`,
    integer `scoreImpact`, `severity`, `category`; overall score capped 0–100, riskLevel thresholds
    LOW <25, MEDIUM 25–49, HIGH 50–74, CRITICAL >=75; deterministic sort and repeatable output.
  - Read-only `loadProjectRiskEvidence(projectId)` uses SELECTs over agreements, milestones,
    deliverables, revisions, disputes, escrows and invoices (no wallet addresses/user ids).
  - Optional `generateRiskNarrative()` uses `riskNarrativeSchema` (cannot carry score/level) and
    `RISK_NARRATIVE_SYSTEM_PROMPT`; provider errors are isolated by the route.
- [x] Updated `backend/src/services/ai/schemas.js`: added `riskFactorSchema` and
  `riskAssessmentSchema`.
- [x] Added `POST /api/ai/risk/projects/:id/analyze` in `backend/src/routes/ai.js`:
  UUID param validation (400), `getAuthorizedProject` (403/404), deterministic assessment always
  returned even when AI disabled/failing, `aiNarrative` + `meta.aiNarrativeStatus`
  DISABLED/OK/FAILED/INVALID, `readOnly: true`. No DB writes.
- [x] Tests:
  - `backend/test/ai.test.js`: added 10 pure engine/narrative tests (healthy score 0, thresholds,
    missing agreement, incomplete terms/payment unfinalized, overdue/deadline conflicts,
    submissions/revisions/reviews/unreleased approvals, disputes, unsecured payment/overdue
    invoices, score cap 100, narrative supplement-only validation). File total 53 tests.
  - `backend/test/api.test.js`: added integration test covering 401, invalid UUID 400, 404,
    outsider 403 before provider call, deterministic 200 with AI disabled, narrative OK/FAILED/
    INVALID statuses, score unchanged in all modes, and 19-table digest snapshot proving no DB
    writes. File total 16 tests.
- [x] Full backend suite: 92/92 passing.

### Phase 3 — Milestone Assistant backend (2026-12-22)
- [x] Added `backend/src/services/ai/milestoneService.js`
  - `allocateMilestoneBudget(budgetUnits, weights)` pure BigInt-only deterministic allocation:
    reserves 1 base unit per milestone, allocates remainder by integer weights, distributes
    indivisible leftover by largest remainder with earlier-index tie-break; asserts exact sum
    equals budget and all amounts > 0; rejects budget < milestone count with 422
    `MILESTONE_ALLOCATION_IMPOSSIBLE`; rejects invalid budgets/weights with 400.
  - `MILESTONE_SYSTEM_PROMPT` / `buildMilestoneUserPrompt` treat brief content as untrusted
    JSON data; AI returns integer weights only, never money amounts.
  - `suggestMilestones()` validates proposal shape, due dates (future, ordered, <= completion),
    computes amounts server-side, re-validates against `milestoneSuggestionResultSchema`, returns
    `{ suggestions, meta: { aiGenerated, readOnly, persisted: false, generatedAt, disclaimer } }`.
- [x] Updated `backend/src/services/ai/schemas.js`
  - `milestoneAiSuggestionSchema.weight` requires positive integer (1–1,000,000).
  - Added strict `milestoneSuggestRequestSchema` with bounded description/deliverables/
    clientRequirements, positive 64-bit base-unit budget string, asset enum, future completion
    date, no extra keys.
- [x] Added `POST /api/ai/milestones/suggest` in `backend/src/routes/ai.js` behind existing auth
  + dedicated AI limiter; no DB queries or writes.
- [x] Tests:
  - `backend/test/ai.test.js`: added 9 tests (BigInt exactness incl. values beyond
    MAX_SAFE_INTEGER, determinism/tie-break, impossible/invalid allocation inputs, request
    schema bounds, prompt security framing, service success/meta, invalid shape/deadlines/
    impossible budget/provider failure, HTTP validation, mocked model success, error mapping and
    unconfigured provider). File total 43 tests.
  - `backend/test/api.test.js`: added end-to-end test with mocked provider verifying exact
    allocation and no new project/milestone rows; file total 15 tests.
- [x] Full backend suite: 81/81 passing.

## Files Changed for InvoicePilot 2.0

New (Phase 1 + Phase 2 + Phase 3):
- `backend/src/services/ai/provider.js`
- `backend/src/services/ai/schemas.js`
- `backend/src/services/ai/agreementService.js` (Phase 2)
- `backend/src/services/ai/milestoneService.js` (Phase 3)
- `backend/src/services/ai/riskService.js` (Phase 4)
- `backend/src/services/ai/assistantService.js` (Phase 5)
- `backend/src/services/ai/projectAccessService.js` (Phase 2)
- `backend/src/routes/ai.js`
- `backend/test/ai.test.js`
- `INVOICEPILOT_2_ROADMAP.md`
- `INVOICEPILOT_2_PROGRESS.md`
- `INVOICEPILOT_2_ARCHITECTURE.md`
- `INVOICEPILOT_2_HANDOFF.md`
- `INVOICEPILOT_2_CHANGELOG.md`

Modified (Phase 1 + Phase 2):
- `backend/src/config/env.js` (AI config block + bounded int helper)
- `backend/src/app.js` (mount `/api/ai`, DI options)
- `backend/src/middleware/errorHandler.js` (optional `code` + `Retry-After` on AppError)
- `backend/test/env-validation.test.js` (AI config tests)
- `backend/test/api.test.js` (Phase 2 end-to-end AI agreement test)
- `.env.example` (Phase 1: secret placeholder restored; AI env template section added)
- `backend/src/routes/ai.js` (Phase 2 route)
- `backend/src/services/ai/schemas.js` (Phase 2 schema updates)

## Database Changes

- None.

## Tests and Actual Results

| Command | Result |
|---|---|
| `cd backend && npm test` (baseline before Phase 1) | 34/34 pass |
| `cd backend && npm test` (after Phase 1) | 58/58 pass |
| `cd backend && node --test test/ai.test.js` (after Phase 2 unit/route tests) | 34/34 pass |
| `cd backend && node --test test/api.test.js` (after Phase 2 integration test) | 14/14 pass |
| `cd backend && npm test` (after Phase 2) | **71/71 pass, 0 fail** |
| `cd backend && npm test` (after Phase 3) | **81/81 pass, 0 fail** |
| `cd backend && npm test` (after Phase 4) | **92/92 pass, 0 fail** |
| `cd backend && npm test` (after Phase 5) | **98/98 pass, 0 fail** |
| `cd frontend && npm run build` (after Phase 6) | success, 3045 modules transformed (~8.6s) |

## Known Issues / Security Notes

1. `.env.example` secret line fixed in Phase 1. The removed value was a real-format Stellar
   Ed25519 secret seed; rotate if it was ever real/shared. Do not print or re-add it.
2. No AI provider is configured on this host (`AI_PROVIDER=none`); live provider calls intentionally
   untested. Automated tests use mocked providers only.
3. Evidence quotes are required by contract and prompt, but the server cannot prove a quote is
   verbatim from the source; the response labels the analysis AI-generated with a verify
   disclaimer. Future UI must present facts as AI-extracted and never auto-accept.
4. Existing project docs still say 19/19 tests and omit migration 004; fix in Phase 7.
5. Existing known limitations unchanged: targeted jobs only, review window expiry cannot
   auto-dispute on-chain, local file storage, external wallet auth-entry signing for extensions
   only dev-verified.
6. Rate limiter storage is in-memory per backend process (same as Phase 1 note).

## Next Task

Phase 7: final verification (full backend test run, frontend build, security/diff review,
frontend disabled/mock smoke check if feasible), update README with accurate setup, environment
variables, AI configuration, endpoints, tests and current status, update all continuity docs
with final commit hashes, commit Phase 7 cleanly.
