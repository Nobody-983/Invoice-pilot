# InvoicePilot — Architecture Overview

## System Architecture

```text
+----------------------------------+     REST + Bearer session JWT     +------------------------------------+
| React + Vite Frontend            | <-------------------------------> | Node.js + Express API              |
| - Three.js 3D Escrow Hero        |                                   | - SEP-10 wallet auth               |
| - Stellar Wallets Kit (Freighter)|                                   | - Zod validation / rate limits     |
| - Invoice Centre + PDF preview   |                                   | - Invoice, project, escrow services|
| - QR payment reference           |                                   | - Stellar RPC / Horizon verifier   |
+----------------+-----------------+                                   +------------------+-----------------+
                 |                                                                    |
                 | Signs challenge XDR +                    SQL (integer base units)  |
                 | Soroban XDR via wallet extension                                   |
                 v                                                                    v
+----------------------------------+     Verified tx / contract state   +------------------------------------+
| Stellar Testnet                  | <-------------------------------> | PostgreSQL 15.7                    |
| - Horizon (balances, payments)   |                                   | - wallet-identified users          |
| - Soroban RPC + Escrow contract  |                                   | - projects, agreements, milestones |
| - USDC / XLM Stellar Asset       |                                   | - invoices, invoice_payments       |
+----------------------------------+                                   | - auth_challenges, auth_sessions   |
                                                                      +------------------------------------+
```

## Wallet-Only Authentication (SEP-10)

All email/password/Gmail/Google OAuth authentication has been removed. The verified Stellar
public wallet address is the account identity.

### Decision: SEP-10 challenge transaction signing

InvoicePilot uses the official Stellar SEP-10 **challenge transaction** pattern through
`@stellar/stellar-sdk` `WebAuth.buildChallengeTx` / `readChallengeTx` /
`verifyChallengeTxSigners`, rather than plain "sign this arbitrary message" flows:

1. The client requests `POST /api/auth/challenge` with its Stellar public key.
2. The backend builds a Stellar transaction containing a random nonce, home domain, web auth
   domain, time bounds and a server signature, valid for 5 minutes (`AUTH_CHALLENGE_TTL_SECONDS`),
   and stores its transaction hash in `auth_challenges`.
3. The wallet signs the exact transaction XDR (`StellarWalletsKit.signTransaction` for Freighter,
   Albedo, xBull, etc.).
4. `POST /api/auth/verify` verifies:
   - the network passphrase matches the configured Stellar network;
   - the challenge exists, belongs to the supplied wallet, has not expired and has not been used;
   - the transaction is signed by the server auth key and carries a valid client signature over
     the exact challenge transaction (`verifyChallengeTxSigners`);
   - the challenge is consumed atomically in PostgreSQL (single-use / replay protection).
5. The backend finds or creates the user by normalized wallet address, records the verified
   wallet, creates a revocable server session (`auth_sessions`) and returns a short-lived JWT
   containing `jti`.

Why SEP-10 is safer than arbitrary message signing: it is the Stellar ecosystem standard, the
transaction carries domain/time/network context, the server signature prevents tampering, and
verification happens over the exact transaction hash using audited SDK helpers.

### Security properties

- Never requests, transmits or stores seed phrases or private keys.
- No email or password columns remain on `users` (migration 002 drops them).
- Server-side session revocation on `POST /api/auth/logout`; `requireAuth` checks session state
  in PostgreSQL and re-reads the user record on every request.
- Rate limiting on `/api/auth/challenge` and `/api/auth/verify`.
- Wrong-network wallets are rejected client-side and server-side.
- A frontend wallet connection alone never authenticates; a valid server session from a signed
  challenge is mandatory. Protected routes are gated on the server session.
- Wallet integration is isolated in `frontend/src/services/wallet.js` behind
  `connectWallet`, `signTransactionWithWallet`, `disconnectWallet` and a provider list, so
  additional Stellar wallets can be added without touching application pages.

### Server auth key

The SEP-10 challenge transaction is signed by a server auth keypair. In production set
`STELLAR_AUTH_SERVER_SECRET`; otherwise it is derived deterministically from `JWT_SECRET`. This
is a server authentication key only and is unrelated to user wallet keys.

## Data Model

### Migrations

1. `database/migrations/001_initial_schema.sql` — original 13-table schema.
2. `database/migrations/002_wallet_auth_and_invoices.sql`:
   - `users`: adds required unique normalized `wallet_address`, optional `username` and
     `avatar_url`; renames `name` to `username`; backfills legacy rows with non-authenticating
     `LEGACY_...` placeholders; drops `email` and `password_hash` columns; removes email lookup.
   - `projects`: replaces `client_email` with `client_wallet_address`.
   - `invoices`: renames `amount_units` to `total_units`; adds `subtotal_units`,
     `discount_units`, `tax_bps`, `tax_units`, `description`, `line_items` JSONB,
     `freelancer_wallet`, `client_wallet`, `payment_instructions`, `share_token`, `viewed_at`,
     `cancelled_at`, `updated_at`; expands status check to
     `DRAFT | SENT | VIEWED | PARTIALLY_PAID | PAID | OVERDUE | CANCELLED`.
   - `invoice_payments`: auditable payment history (amount base units, asset, tx hash unique,
     payer wallet, ledger, paid_at, raw verification metadata).
   - `auth_challenges`: single-use SEP-10 challenges with expiry and used_at.
   - `auth_sessions`: revocable sessions keyed by JWT `jti`.

### Money representation

All monetary values are PostgreSQL `BIGINT` integer base units with 7 decimals
(`1.00 = 10_000_000` stroops). Invoice totals are computed in JavaScript `BigInt`:

```
lineTotal = quantity * unitPriceUnits
subtotal  = sum(lineTotal)
taxUnits  = floor((subtotal - discountUnits) * taxBps / 10000)
total     = subtotal - discountUnits + taxUnits
```

No floating-point arithmetic is used for money calculations on the server.

### Invoice vs escrow distinction

- An **invoice** is a financial document and payment record with its own lifecycle
  (`DRAFT → SENT → VIEWED → PARTIALLY_PAID → PAID`, or `OVERDUE` / `CANCELLED`).
- An **escrow** is on-chain custody in the Soroban contract. Funded escrow is displayed as
  secured funds and tracked with `released_amount_units` / `refunded_amount_units`.
- Creating an invoice or funding an escrow never marks an invoice PAID. Invoice payment status
  changes only after a confirmed Stellar transaction is verified against the destination
  wallet, asset and amount, or when a verified milestone release transaction creates a PAID
  invoice record.
- Invoice detail responses include linked escrow status, secured amount and milestone statuses
  as separate fields.

## Backend Workflows

- **Projects**: freelancer creates a project against a client wallet address; initial agreement
  v1 is hashed (canonical SHA-256) and stored as `PROPOSED`; both parties accept the same
  version to finalize.
- **Escrow**: DB escrow is created only after agreement finalization. Soroban preparation
  endpoints build unsigned XDR for `create_escrow`, `fund_escrow`, `submit_milestone`,
  `approve_milestone`; the connected wallet signs; `/api/stellar/submit` relays the signed XDR;
  `POST /escrows/:id/fund` and `POST /milestones/:id/approve` verify the confirmed transaction
  before changing database state. `GET /escrows/:id/balance` returns DB balance and, when the
  contract is configured, a simulated `get_escrow` view result.
- **Invoices**: full CRUD for drafts, send/share token generation, public share view that marks
  VIEWED, cancel, payment recording with Horizon operation verification, payment history, and
  server-generated PDF (PDFKit + QR code) plus public PDF download for shared links.
- **Disputes**: negotiation messages, party access checks by wallet/id, resolver-only
  resolution recorded after transaction verification.
- **Analytics**: separated metrics for released payments, escrow secured, expected milestones,
  invoice issued/paid/outstanding/overdue, upcoming milestones, active projects, recent
  transactions and 6-month history.

## Frontend

- Wallet-only login UI (`/login`) with Freighter prioritised, modular provider list, handshake
  progress states, user-rejection and unsupported-network errors. In local dev builds only, an
  in-memory ephemeral keypair signer can be used to exercise the real SEP-10 flow; it is not
  available in production builds and stores no keys.
- API-backed `AppContext` loads projects, invoices, disputes and analytics after session
  verification; no demo fixtures are used for application state.
- Premium design system: Inter / Plus Jakarta Sans / JetBrains Mono hierarchy, refined glass
  panels, consistent field/button primitives, subtle animations, skeleton/empty/loading states,
  responsive layouts, and a light "paper" invoice document component used for preview and
  print/share flows.
- Pages: Overview role dashboards (Employer/Freelancer), Projects & Jobs, Project Creation,
  Project Workspace, Agreement Editor, Milestone Timeline, Delivery Review, Invoice Centre (editor,
  preview drawer, payment modal, share modal, PDF), Public Invoice share page, Messages,
  Dispute Workspace, Wallet & Settings.

## Key Invariants

1. **Integer base units only** — all money columns are `BIGINT`; server math uses `BigInt`.
2. **Non-custodial signing** — backend prepares XDR; wallets sign client-side; no private keys.
3. **Confirmed state reconciliation** — escrow funding, milestone release, refunds, dispute
   resolution and invoice payments are recorded only after verified Stellar transactions.
4. **Mutual agreement integrity** — agreement version hash committed before escrow creation.
5. **Deadline & silence protection** — contract rules for timely submissions and timeout
   release remain as implemented in `contracts/src/lib.rs`.
