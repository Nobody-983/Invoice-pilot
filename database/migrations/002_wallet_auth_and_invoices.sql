-- InvoicePilot Migration 002: Wallet-only identity, invoice centre expansion, auth challenges/sessions
-- Rules:
--   1. A verified Stellar public wallet address is the only account identity.
--   2. No email/password authentication columns remain on users.
--   3. All monetary amounts remain BIGINT integer base units (7 decimals stroops).
--   4. Legacy rows are preserved; rows without a verified wallet get a non-authenticating
--      LEGACY_ placeholder so they can never be used to sign in.

-- ---------------------------------------------------------------------------
-- USERS: wallet identity only
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_address VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- Preserve display name in username column (rename once, before adding username)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'name'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'username'
  ) THEN
    ALTER TABLE users RENAME COLUMN name TO username;
  END IF;
END $$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(60);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'name'
  ) THEN
    UPDATE users SET username = COALESCE(username, name);
    ALTER TABLE users DROP COLUMN name;
  END IF;
END $$;

-- Backfill wallet addresses from any already-verified wallets
UPDATE users u
SET wallet_address = w.public_key
FROM (
  SELECT DISTINCT ON (user_id) user_id, public_key
  FROM wallets
  ORDER BY user_id, is_primary DESC, created_at ASC
) w
WHERE u.wallet_address IS NULL AND w.user_id = u.id;

-- Any remaining legacy rows keep their data but cannot authenticate
UPDATE users
SET wallet_address = 'LEGACY_' || REPLACE(id::text, '-', '')
WHERE wallet_address IS NULL;

ALTER TABLE users ALTER COLUMN wallet_address SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_wallet_address_unique ON users (wallet_address);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower_unique
  ON users (LOWER(username)) WHERE username IS NOT NULL;

-- Drop email/password authentication columns completely
ALTER TABLE users DROP COLUMN IF EXISTS email;
ALTER TABLE users DROP COLUMN IF EXISTS password_hash;
ALTER TABLE users ALTER COLUMN username DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- PROJECTS: identify client by Stellar wallet instead of email
-- ---------------------------------------------------------------------------
ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_wallet_address VARCHAR(64);

UPDATE projects p
SET client_wallet_address = u.wallet_address
FROM users u
WHERE p.client_id = u.id AND p.client_wallet_address IS NULL;

UPDATE projects
SET client_wallet_address = 'LEGACY_' || REPLACE(id::text, '-', '')
WHERE client_wallet_address IS NULL;

ALTER TABLE projects ALTER COLUMN client_wallet_address SET NOT NULL;
ALTER TABLE projects DROP COLUMN IF EXISTS client_email;
CREATE INDEX IF NOT EXISTS idx_projects_client_wallet ON projects (client_wallet_address);

-- ---------------------------------------------------------------------------
-- INVOICES: expanded premium invoice model
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoices' AND column_name = 'amount_units'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoices' AND column_name = 'total_units'
  ) THEN
    ALTER TABLE invoices RENAME COLUMN amount_units TO total_units;
  END IF;
END $$;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS subtotal_units BIGINT;
UPDATE invoices SET subtotal_units = total_units WHERE subtotal_units IS NULL;
ALTER TABLE invoices ALTER COLUMN subtotal_units SET NOT NULL;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_units BIGINT NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_bps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_units BIGINT NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS line_items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS freelancer_wallet VARCHAR(64);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS client_wallet VARCHAR(64);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_instructions TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS share_token VARCHAR(96);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS viewed_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE invoices ALTER COLUMN milestone_title DROP NOT NULL;

UPDATE invoices i
SET freelancer_wallet = COALESCE(
      (SELECT u.wallet_address FROM users u WHERE u.id = i.freelancer_id),
      'LEGACY_' || REPLACE(i.id::text, '-', '')
    )
WHERE i.freelancer_wallet IS NULL;

UPDATE invoices i
SET client_wallet = u.wallet_address
FROM users u
WHERE i.client_id = u.id AND i.client_wallet IS NULL;

-- Drop the legacy status check first so old rows can be migrated to the new vocabulary
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_check'
  ) THEN
    ALTER TABLE invoices DROP CONSTRAINT invoices_status_check;
  END IF;
END $$;

UPDATE invoices SET status = 'SENT' WHERE status = 'AWAITING_APPROVAL';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_check'
  ) THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_status_check
      CHECK (status IN ('DRAFT', 'SENT', 'VIEWED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_share_token_unique
  ON invoices (share_token) WHERE share_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_freelancer_wallet ON invoices (freelancer_wallet);
CREATE INDEX IF NOT EXISTS idx_invoices_client_wallet ON invoices (client_wallet);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);

-- ---------------------------------------------------------------------------
-- INVOICE PAYMENTS: auditable payment history (verified Stellar txs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount_units BIGINT NOT NULL CHECK (amount_units > 0),
  asset_code VARCHAR(16) NOT NULL CHECK (asset_code IN ('USDC', 'XLM')),
  tx_hash VARCHAR(128) NOT NULL UNIQUE,
  payer_wallet VARCHAR(64),
  status VARCHAR(24) NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('PENDING', 'CONFIRMED', 'FAILED')),
  ledger BIGINT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_rpc_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments (invoice_id);

-- ---------------------------------------------------------------------------
-- STELLAR WALLET AUTH: single-use SEP-10 challenges + revocable sessions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_hash VARCHAR(64) NOT NULL UNIQUE,
  wallet_address VARCHAR(64) NOT NULL,
  network VARCHAR(24) NOT NULL,
  nonce VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_challenges_wallet ON auth_challenges (wallet_address);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_address VARCHAR(64) NOT NULL,
  jti UUID NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
