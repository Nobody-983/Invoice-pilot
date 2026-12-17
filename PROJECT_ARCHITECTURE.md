# InvoicePilot — Architecture Overview

## System Architecture

```text
+--------------------------+        REST / JWT         +--------------------------+
|   React + Vite Frontend  | <-----------------------> |  Node.js + Express API   |
|  Three.js 3D Escrow Hero |                           |  Auth / RBAC / Validation|
|  Stellar Wallets Kit     |                           |  Horizon / RPC Verifier  |
+------------+-------------+                           +------------+-------------+
             |                                                      |
             | Signs XDR via Wallet Extension                       | SQL (Integer Base Units)
             v                                                      v
+--------------------------+                           +--------------------------+
|   Stellar Testnet RPC    | <-----------------------> |     PostgreSQL 15.7      |
|  Soroban Escrow Contract |   State Reconciliation    |  Migrations + Demo Seeds |
+--------------------------+                           +--------------------------+
```

## Key Invariants
1. **Integer Base Units Only**: All monetary quantities (`total_amount`, `milestone.amount`, `released_amount`) are stored as `BIGINT` (7 decimal stroops: `1.00 = 10_000_000`). No floating-point numbers are ever used for money.
2. **Non-Custodial Signing**: Private keys and seed phrases are never requested, transmitted, or stored. The backend prepares unsigned XDR or transaction payloads; the user's connected Stellar wallet signs client-side.
3. **Confirmed State Reconciliation**: PostgreSQL only records an on-chain escrow deposit, milestone payout, refund, or dispute settlement after verifying the Stellar transaction hash and reading contract state from Stellar Soroban RPC.
4. **Mutual Agreement Integrity**: Both parties must accept the same agreement version. Its canonical JSON payload is hashed with SHA-256 and committed into the Soroban escrow record.
5. **Deadline & Silence Protection**: Timely milestone submissions cannot be auto-refunded if the client delays review past the project deadline; client silence beyond `review_period + grace_period` follows the agreed timeout policy.
