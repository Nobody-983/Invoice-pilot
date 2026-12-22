# InvoicePilot

InvoicePilot is a non-custodial freelance project and payment-protection platform on **Stellar Testnet**.
Employers deposit **USDC/XLM** into a Soroban smart-contract escrow **before work begins**. Freelancers
accept funded jobs, submit deliverables with files/links and an on-chain evidence hash, and employers
release payment only after approving the work. InvoicePilot also provides SEP-10 wallet-only auth,
professional invoices with PDFs, dispute mediation, mutual deadline extensions, and persistent
employer–freelancer messaging.

**InvoicePilot 2.0 adds an optional, server-side AI intelligence layer** (Agreement Intelligence,
Milestone Assistant, deterministic Project Risk Intelligence and a read-only Project Assistant).
The existing Stellar/Soroban escrow remains the sole financial authority: AI never signs transactions,
funds/releases/refunds escrow, approves milestones, resolves disputes or modifies project/financial
records. AI is disabled by default (`AI_PROVIDER=none`) and the app works normally without it. See
`INVOICEPILOT_2_ARCHITECTURE.md`, `INVOICEPILOT_2_PROGRESS.md` and `INVOICEPILOT_2_HANDOFF.md` for the
full InvoicePilot 2.0 implementation record.

## The problem it solves

Freelancers risk doing work without payment; employers risk paying for work that is not delivered.
InvoicePilot removes that trust gap:

- Funds are locked in a Soroban escrow contract, not in InvoicePilot's custody.
- The employer cannot withdraw freely while work is in progress.
- The freelancer cannot withdraw before employer approval (or resolver settlement).
- Deliverables are recorded with a SHA-256 evidence hash anchored on-chain and stored file references.
- The contract rejects duplicate releases/refunds and enforces two-party authorization on extensions.

## How escrow works

1. **Employer posts a job** with scope, milestone amounts, deadline, review window, grace period and
   the assigned freelancer wallet.
2. **Employer funds escrow upfront** — the job is not shown as secured or available to accept until
   the `create_escrow` + `fund_escrow` Soroban transactions are confirmed and verified by the backend.
3. **Freelancer accepts the funded job**. Until acceptance, work submission is blocked.
4. **Freelancer submits deliverables**: description, GitHub repo link, live deployment link, evidence
   URLs, completion notes and up to 5 files (max 8 MB each, allow-listed types, magic-byte validation,
   random stored filenames). The submission's evidence hash is computed over the text/links and each
   file's SHA-256, signed in `submit_milestone`, and verified on-chain.
5. **Employer reviews** the submission:
   - **Approve** → `approve_milestone` releases USDC/XLM to the freelancer; backend verifies the
     confirmed transaction + on-chain milestone state before marking anything paid.
   - **Request revision** → explanation is mandatory, recorded in revision history, notified to the
     freelancer; resubmission deadline is synchronised from on-chain state.
   - **Deadline extension** → either party proposes a new date + reason; the counterparty must agree;
     both wallets then sign the `extend_deadline` transaction sequentially.
   - **Dispute** → freezes only the disputed milestone until the authorized resolver settles it.
   - **Refund** → only for unsubmitted milestones after deadline + grace period; enforced by the
     contract and pre-checked by the backend.
6. **Late submissions** are not auto-rejected: submissions inside the grace window are accepted and
   the employer can still approve and pay. After deadline + grace the contract rejects submission,
   and the employer may claim a refund or both parties can mutually extend the deadline first.

### Employer inactivity / review window

When a freelancer submits on time, InvoicePilot records `review_window_expires_at` from the agreed
terms and notifies the employer. If the window expires without employer action:

- both parties receive a `REVIEW_WINDOW_EXPIRED` notification;
- escrow remains locked — **nothing is auto-refunded or auto-paid**;
- the freelancer can open a dispute with one click in the review workspace so the authorized resolver
  can settle it. (The contract still exposes `claim_timeout` as a low-level safety valve, but
  InvoicePilot intentionally does not expose it and routes inactivity to dispute resolution instead.)

## Roles

**Employer (`client` role)**
- Post jobs, define milestones/deadlines, fund escrow upfront.
- Review submitted work, inspect links/files, approve & release payment.
- Request revisions, agree to deadline extensions, reclaim eligible refunds, open disputes.
- Message freelancers in a shared per-pair conversation.

**Freelancer (`freelancer` role)**
- Browse funded jobs assigned to their wallet, accept funded jobs.
- Submit deliverables, files and evidence; respond to revision requests.
- Agree to deadline extensions, open disputes, message employers.
- Receive approved USDC/XLM payments to their own wallet.

Roles are enforced server-side from the authenticated SEP-10 session user record — never trusted from
frontend input. A user can select their workspace role in Wallet & Settings; backend endpoints check it.

## General messaging

- **One persistent conversation per employer/freelancer wallet pair**, shared across all their projects.
- Text messages with sender, timestamp, read state and unread counts.
- Message notifications for the recipient.
- Strict authorization: only the two participant wallets can read or send; third parties get `403`.
- Simple polling refresh (10s) in the Messages page, plus header unread badges and notification bell.

## Dashboard & navigation

- **Employer dashboard**: total jobs, active jobs, funded escrow, pending reviews, completed jobs,
  jobs awaiting freelancer acceptance, upcoming deadlines, recent transactions, notifications/messages.
- **Freelancer dashboard**: available funded jobs, accepted/active/completed projects, pending
  submissions, revision requests, awaiting review, confirmed earnings, upcoming deadlines, recent
  transactions, notifications/messages.
- All metrics are computed from real PostgreSQL records (no fabricated statistics).
- The old reports/analytics page was removed from navigation and routes; backend reporting, invoice
  history, transactions and audit endpoints remain intact.

## Technology stack

- **Frontend**: React 18, Vite, Tailwind CSS, React Router, Framer Motion, Three.js, Lucide icons,
  `@stellar/stellar-sdk` (v17), `@creit.tech/stellar-wallets-kit`, axios, qrcode. The four AI panels
  live under `frontend/src/components/ai/`.
- **Backend**: Node.js 22+ (ES modules), Express, PostgreSQL, Zod validation, JWT sessions,
  express-rate-limit, `@stellar/stellar-sdk` (v14), PDFKit, qrcode. AI uses native `fetch` with
  replaceable `openai-compatible` / `anthropic` adapters — no AI SDK dependency. All AI routes live
  under `/api/ai` and are read-only/stateless.
- **Smart contract**: Rust + Soroban SDK 30 (`contracts/src/lib.rs`); unchanged in InvoicePilot 2.0.
- **Database migrations**:
  - `database/migrations/001_initial_schema.sql`
  - `database/migrations/002_wallet_auth_and_invoices.sql`
  - `database/migrations/003_jobs_submissions_messaging_extensions.sql`
  - `database/migrations/004_project_deletion_requests.sql`
  - No migration was added for InvoicePilot 2.0 AI features.

## Security model

- **SEP-10 wallet-only auth**: single-use, short-lived challenge transactions; replay/expiry/
  wrong-wallet/wrong-network rejection; revocable JWT sessions verified against `auth_sessions`.
- **No private keys stored on the backend.** The backend prepares transactions; users sign with their
  own wallet. The local development ephemeral signer is memory-only and development-builds only.
- **No secrets in frontend code or `.env.example`.** `.env` files are gitignored.
- **Role & ownership checks** on every route; project participant checks for submissions/files,
  extension requests, disputes and messages.
- **File upload security**: extension allow-list, MIME sanity check, magic-byte verification, 8 MB
  per file, max 5 files per submission, random stored filenames, SHA-256 recorded, active content
  (HTML/SVG/JS) rejected, downloads require an authenticated participant and are served as
  `attachment` with `X-Content-Type-Options: nosniff`.
- **Blockchain verification**: funding, release, revision, dispute, resolution, refund and deadline
  extension confirmations verify the transaction hash, contract ID, method and arguments on Stellar
  RPC and read authoritative contract state before changing PostgreSQL. Frontend-supplied payment
  status is never trusted.
- **Unfunded account handling**: SEP-10 login verifies signatures offline, so a wallet can log in
  before it exists on Testnet. `prepare-*` endpoints distinguish an unfunded account from an RPC
  indexing lag and return an actionable Friendbot funding message; the UI activates all connected
  Testnet wallets via Friendbot and polls Horizon visibility before preparing transactions.
- **Duplicate protection**: idempotency keys on funding/release; contract enforces single release/
  refund; database checks prevent duplicate open extension requests; accepted jobs/submissions check
  current state.
- **Escrow state consistency**: DB deadlines are synchronised from on-chain state after revision or
  extension execution.
- **AI is an intelligence layer, never a financial authority**: no AI code path calls Stellar
  transaction builders, contract submission, escrow/milestone approval, refund, dispute resolution
  or any DB write. AI endpoints are read-only and verified by database snapshot tests.
- **AI keys stay server-side**: AI configuration lives only in backend environment variables
  (`AI_API_KEY`, etc.), never in `VITE_*` variables, frontend code, API responses or logs. The
  `/api/ai/status` endpoint returns only `{ configured, provider, model }` through a strict schema.
- **AI prompt-injection and output controls**: supplied agreements, project briefs, snapshots and
  chat messages are treated as untrusted JSON data with explicit anti-injection system rules;
  responses are JSON-parsed and Zod-validated with bounded strings/arrays and unknown fields
  stripped; errors are sanitized (`AI_NOT_CONFIGURED`, `AI_PROVIDER_ERROR`, `AI_RATE_LIMITED`,
  `AI_TIMEOUT`, `AI_INVALID_RESPONSE`) without echoing raw model output or provider bodies.
- **AI authorization and rate limiting**: every `/api/ai` route requires a valid session and passes
  through a dedicated per-user AI rate limiter; project-scoped routes reuse the existing project
  participant/platform-role authorization and enforce it before loading data or calling the
  provider. Milestone budget allocations are performed server-side in BigInt and must sum exactly
  to the supplied budget; risk scores are computed by deterministic rules, with any AI narrative
  strictly supplemental.

## Installation & running

Prerequisites: Node.js 22+ (verified with Node v22.24.0), PostgreSQL 15+, npm. Rust toolchain only
needed for contract tests. The existing dependency set covers InvoicePilot 2.0; no new packages are
required for the AI features.

```bash
cd /home/acknowlege/Desktop/invoicepilot

# 1. Environment (never commit these files)
cp .env.example backend/.env
cp frontend/.env.example frontend/.env
# Fill backend/.env with DATABASE_URL, JWT_SECRET, STELLAR_AUTH_SERVER_SECRET,
# STELLAR_ESCROW_CONTRACT_ID, STELLAR_RESOLVER_PUBLIC_KEY, asset addresses.
# AI is optional: leave AI_PROVIDER=none to disable AI features (default), or configure
# AI_PROVIDER, AI_API_KEY, AI_MODEL and optional AI_BASE_URL/AI_TIMEOUT_MS/... server-side only.
# Fill frontend/.env with VITE_API_URL, VITE_ESCROW_CONTRACT_ID, VITE_USDC_ISSUER, network values.
# Only public Testnet values belong in VITE_* variables.

# 2. Backend
cd backend
npm install
npm run migrate     # applies migrations 001-004 (idempotent)
npm run seed        # optional demo data
npm run dev         # http://localhost:4000

# 3. Frontend (new terminal)
cd ../frontend
npm install
npm run dev         # http://localhost:5173
```

For production, set the same backend environment variables in the hosting dashboard, run
`npm run migrate` once against the production database with approval, use a persistent upload
directory (`UPLOAD_DIR`) for submissions, and configure `FRONTEND_URL` to the exact frontend origin
without a trailing slash. To deploy AI features, set `AI_PROVIDER` (`openai-compatible` or
`anthropic`), `AI_API_KEY`, `AI_MODEL`, and optionally `AI_BASE_URL`; keep `AI_PROVIDER=none` until
provider credentials are ready.

Open `http://localhost:5173`, click **Connect Stellar Wallet** and approve the SEP-10 challenge in
Freighter/Albedo/xBull. In local development builds only, **Local development options → Connect Dev
Wallet (Testnet)** creates an in-memory ephemeral keypair (funded automatically via Friendbot when
needed) to exercise the real SEP-10 and Soroban flows. Dev wallets are lost on full page reload.

### Required environment variables

Backend (`backend/.env`):
- `DATABASE_URL` — PostgreSQL connection string
- `JWT_SECRET` — session signing secret
- `STELLAR_AUTH_SERVER_SECRET` — SEP-10 server auth key (never a user wallet key)
- `STELLAR_ESCROW_CONTRACT_ID` — deployed Soroban escrow contract
- `STELLAR_RESOLVER_PUBLIC_KEY` — authorized dispute resolver public key
- `STELLAR_NETWORK`, `STELLAR_RPC_URL`, `STELLAR_HORIZON_URL`, `STELLAR_NETWORK_PASSPHRASE`
- `STELLAR_XLM_SAC_ADDRESS`, `STELLAR_USDC_ISSUER`, `STELLAR_USDC_SAC_ADDRESS`
- Optional: `UPLOAD_DIR` (defaults to `backend/uploads`, gitignored)
- Optional AI configuration (backend only; default AI disabled):
  - `AI_PROVIDER` — `none` (default) | `openai-compatible` | `anthropic`
  - `AI_API_KEY` — provider API key (never commit; never expose in frontend)
  - `AI_MODEL` — model identifier
  - `AI_BASE_URL` — optional provider base URL (HTTPS required; loopback HTTP allowed only in dev)
  - `AI_TIMEOUT_MS` — default 20000 (bounded)
  - `AI_MAX_OUTPUT_TOKENS` — default 2000 (bounded)
  - `AI_RATE_LIMIT_PER_15_MIN` — default 20 requests per user (dedicated AI limiter)
  - Invalid values fall back to the disabled default; the app still starts normally.

Frontend (`frontend/.env`):
- `VITE_API_URL`
- `VITE_STELLAR_NETWORK`, `VITE_STELLAR_NETWORK_PASSPHRASE`
- `VITE_ESCROW_CONTRACT_ID`, `VITE_USDC_ISSUER`
- No AI keys or AI provider settings belong in frontend variables.

### Stellar Testnet configuration (already deployed)

- Escrow contract: `CBHC7G6F5SMYIG4FGVBJS547JO7XYQ2UGHHIVBEIXOFDZYP4M2NNOXWD`
- Resolver public key: `GBESQXC3VAMWANDI3PQ2UD5LYHM6E3SFTGKFGVJFSIV75QTUB3LIB6XK`
- XLM SAC: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- USDC issuer: `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- USDC SAC: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

The existing deployed contract was reused; no redeployment was performed.

## InvoicePilot 2.0 AI intelligence features (optional, read-only)

All AI endpoints require the normal Bearer wallet session and pass through a dedicated per-user AI
rate limiter. When `AI_PROVIDER=none` (default), `/api/ai/status` reports `configured: false`, the
three AI-generation panels show a clear disabled notice, and the deterministic Risk Intelligence
panel still works.

- **Agreement Intelligence** (`POST /api/ai/agreements/analyze`): accepts either `{ text }` (up to
  30,000 chars, non-blank) or `{ projectId }` (authorized participant/platform role; latest
  agreement loaded server-side). Returns extracted facts with supporting evidence quotes, missing
  information, ambiguities, risks and separately labeled AI recommendations, plus a read-only
  disclaimer. Never accepts, edits, signs or saves the agreement.
- **Milestone Assistant** (`POST /api/ai/milestones/suggest`): accepts project description,
  deliverables, `budgetUnits` (base-unit string), `assetCode`, future completion date and optional
  client requirements. The model returns milestone text and integer relative weights only; the
  backend computes exact allocations in BigInt with deterministic largest-remainder distribution
  so amounts are positive and sum exactly to `budgetUnits`. Suggestions return to the UI and are
  only copied into the editable project form after an explicit "Apply suggestions to form" click.
  Nothing is persisted or created by the endpoint.
- **Project Risk Intelligence** (`POST /api/ai/risk/projects/:id/analyze`): deterministic rules over
  real project records produce risk score (0–100), level (LOW/MEDIUM/HIGH/CRITICAL), factors with
  observed facts + inferred risk + recommendation, and recommended actions for agreement gaps,
  unsecured payment, overdue/approaching deadlines, missing submissions, revisions, review delays,
  disputes and overdue invoices. Optional AI explanation is supplemental only and never changes
  the score; provider failures never fail the endpoint.
- **Project Assistant** (`POST /api/ai/projects/:id/assistant`): read-only chat over a minimal
  authorized project snapshot (no wallet addresses, user ids, client names, file contents or other
  projects). Messages are bounded (1–10, last must be user, per-message/total character caps);
  answers state when information is unavailable and cannot execute actions or access other projects.

Frontend integration: `AgreementIntelligencePanel` in the Agreement Editor, `MilestoneAssistantPanel`
in Project Creation, and `ProjectRiskPanel` + `ProjectAssistantPanel` in the Project Workspace. Each
panel has loading, empty, error/retry, success and (where applicable) disabled states and labels
AI-generated content. No AI feature can sign, fund, release, refund, approve milestones, resolve
disputes or alter escrow state.

## API overview (new/changed endpoints)

New authenticated endpoints:
- Jobs: `POST /api/jobs`, `GET /api/jobs/available`, `GET /api/jobs/:id`,
  `POST /api/jobs/:id/accept`
- Submissions/files: `POST /api/milestones/:id/files`,
  `DELETE /api/milestones/:id/files/:fileId`,
  `GET /api/milestones/:id/submissions`, `GET /api/projects/:id/submissions`,
  `GET /api/submissions/files/:fileId/download`
- Messaging: `GET /api/conversations`, `POST /api/conversations`,
  `GET /api/conversations/:id/messages`, `POST /api/conversations/:id/messages`,
  `POST /api/conversations/:id/read`
- Notifications: `GET /api/notifications`, `POST /api/notifications/:id/read`,
  `POST /api/notifications/read-all`
- Dashboard: `GET /api/dashboard` (role-aware metrics)
- Deadline extensions: `POST /api/milestones/:id/extensions`, `GET /api/extensions/:id`,
  `POST /api/extensions/:id/respond`, `POST /api/extensions/:id/cancel`,
  `POST /api/extensions/:id/prepare`, `POST /api/extensions/:id/sign`,
  `POST /api/extensions/:id/confirm`
- AI intelligence (InvoicePilot 2.0, read-only): `GET /api/ai/status`,
  `POST /api/ai/agreements/analyze`, `POST /api/ai/milestones/suggest`,
  `POST /api/ai/risk/projects/:id/analyze`, `POST /api/ai/projects/:id/assistant`

Existing escrow, milestone, dispute, invoice, analytics and Stellar endpoints remain available.
The full request/response contracts and error codes are documented in
`INVOICEPILOT_2_ARCHITECTURE.md`.

## Tests and verification (actual results)

InvoicePilot 2.0 verification performed on 2026-12-22 (all AI provider calls mocked; no paid API
calls, no Testnet/Mainnet transactions):

```bash
cd backend && npm test
# 98/98 passing — existing auth/session/project/agreement/escrow/invoice/dashboard/Stellar tests
# plus 58 AI tests and 17 API integration tests covering:
# - AI provider adapter request/response shapes, structured-output validation, timeouts, 429
#   Retry-After, sanitized errors, disabled default, strict status non-leakage
# - Agreement Intelligence limits, untrusted-input framing, fact-vs-recommendation separation,
#   evidence-required facts, ownership 403 and no-write snapshot
# - Milestone budget exact BigInt invariants (including > Number.MAX_SAFE_INTEGER), remainder
#   determinism, impossible-budget 422, deadline validation, no project/milestone row creation
# - Deterministic risk rules, score thresholds/cap, narrative supplement-only isolation,
#   ownership, provider failure fallback and no-write snapshot
# - Project Assistant request bounds, snapshot privacy whitelist, prompt-injection framing,
#   ownership/data-isolation, read-only errors and no-write snapshot

cd frontend && npm run build
# Production build succeeds (3045 modules transformed; existing chunk-size warning only).

cd contracts && cargo test
# Existing Soroban contract suite (12 tests) was left unchanged in InvoicePilot 2.0; run it to
# verify the contract locally if the Rust toolchain is available.

cd backend && npm run e2e
# Real Stellar Testnet E2E passed (latest run 2026-12-19T19:54:23Z):
# funding guard, XLM full lifecycle (create/fund/submit/revision/resubmit/approve x2 with exact
# balance delta), USDC escrow flow (0.5 USDC, exact balance delta), dispute + resolver split,
# past-due refund. Results written to scripts/e2e-testnet-results.json.
# The USDC flow expects ~/.hermes/cache/scratch/e2e-usdc-client.json to hold a Testnet account
# with a USDC trustline and at least 0.5 USDC; the script creates the file with a fresh address
# and instructions if it is missing.

cd backend && node scripts/e2e-extension-live.mjs
# Real Testnet verification of employer job + funded acceptance + two-party extend_deadline
# (sequential Soroban auth-entry + envelope signing), verified tx hash and PostgreSQL deadline.
```

Browser verification against the running dev servers confirmed (latest run):
- **InvoicePilot 2.0 AI UI smoke test (2026-12-22, mocked provider + test DB):** all four
  frontend panels were exercised in a browser: Agreement Intelligence rendered extracted facts
  with evidence quotes plus separated missing/ambiguity/risk/recommendation sections; Milestone
  Assistant generated suggestions, displayed the exact-budget check and copied them into the
  editable form only after clicking "Apply suggestions to form" (no project created); Risk
  Intelligence displayed deterministic factors/observed facts plus the supplemental AI
  explanation; Project Assistant answered via quick prompt. With `AI_PROVIDER=none`, Agreement
  Intelligence, Milestone Assistant and Project Assistant showed disabled notices while
  deterministic Risk Intelligence still produced a complete assessment.
- Pre-2.0 browser/Testnet verification (latest run):
- Dev-wallet SEP-10 login works after fixing classic operation-source envelope signing.
- Employer role switch, job posting, automatic Friendbot activation of an unfunded Testnet wallet,
  and real on-chain XLM escrow funding through the UI:
  escrow `#97306762493734`, funding tx
  `8824c2de378d051aafffd50affe85004b702fb90b7ec99e6aff2cfcd41d5797a`.
- Dashboard, Projects, Messages, Invoice Centre, Dispute Workspace and Wallet & Settings render
  without console errors or layout overflow.
- Earlier verified flows also covered funded job acceptance, submission with uploaded files and
  on-chain evidence hashes, shared conversation messaging, and release/refund/dispute flows through
  the Testnet E2E suite.

## Recommended demo sequence

1. **Employer**: open `/login` → Local development options → Connect Dev Wallet → Wallet & Settings →
   select **Client / Employer** → Save profile.
2. **Freelancer**: in a separate browser profile/incognito, connect a second dev wallet (or Freighter
   with Testnet USDC) and copy its `G...` address. Leave it on Freelancer role.
3. **Employer**: click **Post a New Job** → fill title/scope, paste freelancer wallet, choose
   **USDC** (or XLM for an ephemeral dev wallet without USDC), set milestones/deadlines → submit.
4. On the job workspace, click **Deposit …** → confirm → sign with the employer wallet. Show the
   verified on-chain escrow ID and funding transaction hash. (Unfunded jobs never appear as secured.)
5. **Freelancer**: go to **Projects & Jobs** → see the funded job under **Available funded jobs** →
   **Accept job**.
6. **Freelancer**: open **Delivery & review** → fill completion description, GitHub repo URL, live
   deployment URL, evidence links, completion notes → attach a file (e.g. PNG/PDF/TXT) → **Hash &
   submit for review**. Show the evidence hash, submission ID, file reference and on-chain verification.
7. **Employer**: open the project → **Delivery & review** → inspect links and download the attachment
   → optionally **Request revision** (requires explanation), or **Approve & release on-chain** and
   sign. Show the confirmed USDC/XLM release transaction and updated balances/status.
8. Demonstrate **Request deadline extension** on an active milestone: both parties agree, freelancer
   signs the authorization entry first, then employer signs the final transaction; show the updated
   on-chain deadline and tx hash.
9. Open **Messages** from the project workspace: send messages both ways, show unread badge, read
   state and notification bell.
10. Open the role dashboards: employer metrics (funded escrow, pending reviews, upcoming deadlines,
    recent transactions) and freelancer metrics (available jobs, active projects, earnings).

## Known limitations

- **Job targeting**: the existing deployed contract binds an escrow to a specific freelancer address
  at `create_escrow`. InvoicePilot therefore models an employer job as targeted to an assigned
  freelancer wallet (who must have connected once), funded upfront, then accepted by that freelancer.
  A fully open public job marketplace with post-funding freelancer selection would require a new
  contract design/redeployment.
- **Employer inactivity**: review-window expiry notifies both parties and keeps funds locked; it
  cannot auto-execute on-chain `open_dispute` without a participant signature. The freelancer gets a
  one-click dispute action. Resolver settlement uses the existing resolver wallet flow.
- **File storage**: uploads are stored on the backend filesystem under `backend/uploads` with random
  names and database metadata. For production, point `UPLOAD_DIR` at persistent/object storage; do not
  treat container-local disk as durable production storage.
- **Deadline extension on real wallets**: the dev signer signs Soroban auth entries directly. External
  wallets must support Soroban authorization-entry signing when they are the non-source freelancer;
  Freighter supports Soroban transaction signing in current versions, but only the dev-wallet path was
  exercised end-to-end in this environment.
- **On-chain extension ordering**: auth-entry signatures change the transaction hash, so the
  freelancer must sign the authorization entry before the employer signs the final envelope. The UI
  guides this order explicitly.
- **Direct invoice payments** verify classic Horizon payment operations; Soroban SAC transfer events
  are not parsed for invoices (escrow releases are verified from contract transactions).
- **Dev ephemeral wallets** live in memory only and are lost on page reload; use a real Testnet wallet
  for longer demos.
- **USDC on Testnet** requires a trustline and a funded balance. Ephemeral dev wallets are Friendbot
  funded with XLM only; choose XLM for a quick dev-wallet demo or use a pre-funded USDC Testnet wallet
  for the USDC demo.
- **AI provider disabled by default**: no live provider key is configured in this repository;
  automated tests use mocked providers. Real provider behaviour depends on the configured model and
  endpoint. AI panels show a disabled notice until an operator configures server-side provider
  credentials.
- **AI output limitations**: agreement evidence quotes are required by schema/prompt and labelled as
  AI-extracted for verification; the server cannot semantically prove a quote is verbatim. Risk
  scoring is deterministic and authoritative; AI narrative is supplemental only and never changes
  the score. Prompt-injection defenses are layered but not a substitute for server-side read-only
  authorization, schema validation and the absence of financial write paths.
- **AI rate limiting** uses express-rate-limit in-memory storage per backend process; horizontally
  scaled deployments would need a shared store for global per-user limits.
- Legacy pre-migration user rows remain with placeholder wallet addresses and cannot authenticate.
