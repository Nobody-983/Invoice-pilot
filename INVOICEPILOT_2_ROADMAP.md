# InvoicePilot 2.0 — Roadmap

## Product Vision

InvoicePilot 2.0 is an AI-enhanced financial workspace for freelancers and clients. It makes
freelance agreements clearer, milestone planning smarter, project risks more visible and payment
workflows easier to understand.

The existing Stellar Testnet + Soroban escrow infrastructure remains the financial authority.
AI is an intelligence layer only: it never signs transactions, funds escrows, releases payments,
approves milestones, resolves disputes, initiates refunds or modifies contract state.

## Ground Rules

- Upgrade the existing application; do not rebuild it.
- No new dependencies without explicit approval. The planned design uses only Node 22 built-in
  `fetch`, existing `zod`, `express-rate-limit`, `express`, `pg`, and existing frontend libraries.
- AI provider configuration stays server-side (`backend/.env`), never in `VITE_*` variables.
- The application must keep working normally when no AI provider is configured or when the
  provider fails.
- Every financial action stays on the existing Prepare -> Wallet Sign -> Submit -> Verify path.

## Baseline (as inspected)

- React 18 + Vite + Tailwind frontend, Express (ESM) backend, PostgreSQL 15, Soroban escrow
  contract (deployed, unchanged).
- SEP-10 wallet-only auth; revocable JWT sessions; role checks; project participant checks.
- Employer jobs, funded-job acceptance, submissions with files, revisions, mutual deadline
  extensions, messaging, notifications, role dashboards, invoices/PDFs, disputes.
- Migrations 001–004 exist (004 is mutual project deletion/archival; missing from older docs).
- Backend baseline test run on 2026-12-22: 34/34 passing (`cd backend && npm test`).
- Existing documentation (`README.md`, `PROJECT_ARCHITECTURE.md`, `PROJECT_PROGRESS.md`) says
  19 tests; that count is stale.

## Planned Features

### A. AI Agreement Intelligence
Analyse pasted agreement text (or the current project's latest agreement terms) and return:
main terms, client/freelancer obligations, payment terms, milestone amounts, deadlines,
revision limits, missing requirements, ambiguous clauses and potential risks. Extracted facts are
separated from AI recommendations. Nothing is auto-accepted or persisted as a legal decision.

### B. Intelligent Milestone Assistant
Accept project description, budget, deliverables, expected completion date and client
requirements; return suggested milestone titles, descriptions, acceptance criteria, amount
allocations and deadlines. Allocation math is performed server-side with BigInt and must sum
exactly to the project budget. Users review and explicitly apply suggestions in the existing
create-project/job form; nothing is written to the database by the AI endpoint.

### C. Project Risk Intelligence
Deterministic rules engine reads real project records (milestones, revisions, submissions,
extensions, disputes, escrows) and returns risk level, supporting evidence and recommended
actions for: overdue milestones, upcoming deadlines, repeated revisions, delayed reviews,
missing submissions, unresolved disputes and potential payment delays. Optional AI narrative is
clearly labelled and grounded in the deterministic evidence. No fabricated history.

### D. Project Intelligence Assistant
Read-only conversational assistant inside the project workspace. Server builds a minimal,
authorized project snapshot (only for a participant of that project) and answers questions about
status, milestones, payment obligations, agreement terms, revision limits, deadlines, dispute
status and recommended next steps. No write operations and no cross-project data exposure.

## AI Integration Architecture (proposed)

- Backend AI service with a replaceable provider adapter layer, using native `fetch`:
  - `openai-compatible` (OpenAI and compatible endpoints via configurable base URL)
  - `anthropic`
  - default `none` / disabled -> AI endpoints return a structured 503; rest of app unaffected
- Config via server-side env vars only: `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, optional
  `AI_BASE_URL`, `AI_TIMEOUT_MS`, `AI_MAX_OUTPUT_TOKENS`, `AI_RATE_LIMIT_PER_15_MIN`.
- Structured output enforced by JSON-only prompts plus server-side Zod schemas.
- Provider failures, timeouts, provider rate limits and invalid model output are mapped to
  sanitized AppError responses. No secrets or prompts logged.
- Dedicated per-user rate limiter on AI endpoints using existing `express-rate-limit`.
- No database migration planned for Phase 1. AI analyses/suggestions are stateless responses.
  Optional persistence/audit of AI runs is a later phase requiring separate approval.

## Implementation Phases

| Phase | Scope | Status |
|---|---|---|
| 0 | Inspect repo, confirm baseline, create continuity docs, present plan | Complete |
| 1 | AI service core: config, provider adapters, structured output, error handling, rate limit, status endpoint, tests | Complete (58/58 tests passing) |
| 2 | Agreement Intelligence backend endpoint + validation + tests | Complete (71/71 tests passing) |
| 3 | Milestone Assistant backend endpoint + exact BigInt allocation + tests | Complete (81/81 tests passing) |
| 4 | Project Risk Intelligence deterministic engine + endpoint + tests | Complete (92/92 tests passing) |
| 5 | Project Intelligence Assistant backend endpoint + ownership/data-isolation tests | Complete (98/98 tests passing) |
| 6 | Frontend integration: API client + panels in Agreement Editor, Project Creation, Project Workspace | Complete (production build passing) |
| 7 | Full test run, frontend production build, docs update, git checkpoints | Complete (98/98 backend, build + browser smoke passing) |

## Dependencies

- No new npm/cargo/pip dependencies required for the planned phases.
- Node.js 22+ is present (`v22.24.0`); PostgreSQL is running; existing backend tests use it.
- An AI provider API key is NOT required for implementation or automated tests (tests use an
  injected/mocked provider). A real provider key is only needed for live manual AI use.
- Provider choice (OpenAI-compatible vs Anthropic) is config-driven; no code change needed to
  switch once adapters exist.

## Completion Status

- [x] Project inspection and baseline test run
- [x] Continuity documents created
- [x] Plan approval by user
- [x] Phase 1 implementation + tests (58/58 passing on 2026-12-22)
- [x] Phase 2 implementation + tests (71/71 passing on 2026-12-22)
- [x] Phase 3 implementation + tests (81/81 passing on 2026-12-22)
- [x] Phase 4 implementation + tests (92/92 passing on 2026-12-22)
- [x] Phase 5 implementation + tests (98/98 passing on 2026-12-22)
- [x] Phase 6 frontend integration (production build passing on 2026-12-22)
- [x] Phase 7 final verification + documentation update (98/98 backend tests, frontend build,
  mocked + disabled provider browser smoke test, README/continuity docs updated)
