-- InvoicePilot PostgreSQL Initial Schema
-- Rules:
--   1. All monetary amounts stored as BIGINT integer base units (7 decimal stroops: 1.00 = 10_000_000).
--   2. Never store wallet private keys or seed phrases.
--   3. Blockchain tx_hash values are globally unique.
--   4. Seeded demo records are explicitly flagged with is_demo = TRUE.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL CHECK (role IN ('freelancer', 'client', 'resolver', 'admin')),
  company VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key VARCHAR(64) NOT NULL,
  network VARCHAR(24) NOT NULL CHECK (network IN ('TESTNET', 'MAINNET')),
  provider VARCHAR(64) NOT NULL DEFAULT 'StellarWallet',
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, public_key, network)
);

CREATE INDEX IF NOT EXISTS idx_wallets_public_key ON wallets(public_key);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  freelancer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_id UUID REFERENCES users(id) ON DELETE SET NULL,
  client_name VARCHAR(160) NOT NULL,
  client_email VARCHAR(255) NOT NULL,
  asset_code VARCHAR(16) NOT NULL CHECK (asset_code IN ('USDC', 'XLM')),
  asset_address VARCHAR(128) NOT NULL,
  network VARCHAR(24) NOT NULL DEFAULT 'TESTNET' CHECK (network IN ('TESTNET', 'MAINNET')),
  total_amount_units BIGINT NOT NULL CHECK (total_amount_units > 0),
  status VARCHAR(40) NOT NULL DEFAULT 'PENDING_AGREEMENT',
  deadline_at TIMESTAMPTZ NOT NULL,
  handover_freelancer_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  handover_client_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projects_freelancer ON projects(freelancer_id);
CREATE INDEX IF NOT EXISTS idx_projects_client ON projects(client_id);

CREATE TABLE IF NOT EXISTS agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  terms_json JSONB NOT NULL,
  agreement_hash VARCHAR(64) NOT NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'REVISION_REQUESTED', 'FINALIZED')),
  freelancer_accepted_at TIMESTAMPTZ,
  client_accepted_at TIMESTAMPTZ,
  revision_note TEXT,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, version)
);

CREATE TABLE IF NOT EXISTS milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agreement_id UUID REFERENCES agreements(id) ON DELETE SET NULL,
  milestone_index INTEGER NOT NULL CHECK (milestone_index > 0),
  title VARCHAR(200) NOT NULL,
  acceptance_criteria TEXT NOT NULL,
  amount_units BIGINT NOT NULL CHECK (amount_units > 0),
  due_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'LOCKED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION_REQUESTED', 'APPROVED', 'RELEASED', 'DISPUTED', 'RESOLVED', 'REFUNDED')
  ),
  revisions_used INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, milestone_index)
);

CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(project_id);

CREATE TABLE IF NOT EXISTS escrows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  contract_id VARCHAR(128),
  onchain_escrow_id BIGINT,
  asset_code VARCHAR(16) NOT NULL CHECK (asset_code IN ('USDC', 'XLM')),
  asset_address VARCHAR(128) NOT NULL,
  network VARCHAR(24) NOT NULL DEFAULT 'TESTNET' CHECK (network IN ('TESTNET', 'MAINNET')),
  agreement_hash VARCHAR(64) NOT NULL,
  total_amount_units BIGINT NOT NULL CHECK (total_amount_units > 0),
  released_amount_units BIGINT NOT NULL DEFAULT 0 CHECK (released_amount_units >= 0),
  refunded_amount_units BIGINT NOT NULL DEFAULT 0 CHECK (refunded_amount_units >= 0),
  status VARCHAR(40) NOT NULL DEFAULT 'CREATED' CHECK (
    status IN ('CREATED', 'FUNDED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION_REQUESTED', 'APPROVED', 'DISPUTED', 'RESOLVED', 'REFUNDABLE', 'REFUNDED', 'COMPLETED')
  ),
  funded_tx_hash VARCHAR(128) UNIQUE,
  funded_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deliverables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  submitted_by UUID NOT NULL REFERENCES users(id),
  summary TEXT NOT NULL,
  preview_url TEXT,
  evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_hash VARCHAR(64) NOT NULL,
  handover_notes TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  escrow_id UUID REFERENCES escrows(id) ON DELETE SET NULL,
  opened_by UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  disputed_amount_units BIGINT NOT NULL CHECK (disputed_amount_units > 0),
  status VARCHAR(32) NOT NULL DEFAULT 'NEGOTIATION' CHECK (status IN ('NEGOTIATION', 'MEDIATION', 'RESOLVED')),
  negotiation_deadline_at TIMESTAMPTZ NOT NULL,
  resolution_type VARCHAR(32) CHECK (resolution_type IN ('FREELANCER', 'CLIENT', 'SPLIT')),
  freelancer_pct INTEGER CHECK (freelancer_pct >= 0 AND freelancer_pct <= 100),
  client_pct INTEGER CHECK (client_pct >= 0 AND client_pct <= 100),
  resolved_by UUID REFERENCES users(id),
  resolution_tx_hash VARCHAR(128) UNIQUE,
  resolved_at TIMESTAMPTZ,
  messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  escrow_id UUID REFERENCES escrows(id) ON DELETE SET NULL,
  milestone_id UUID REFERENCES milestones(id) ON DELETE SET NULL,
  tx_hash VARCHAR(128) NOT NULL UNIQUE,
  tx_type VARCHAR(40) NOT NULL CHECK (tx_type IN ('CREATE_ESCROW', 'FUND_ESCROW', 'RELEASE_MILESTONE', 'RESOLVE_DISPUTE', 'CLAIM_REFUND')),
  asset_code VARCHAR(16) NOT NULL,
  asset_address VARCHAR(128) NOT NULL,
  amount_units BIGINT NOT NULL CHECK (amount_units >= 0),
  network VARCHAR(24) NOT NULL DEFAULT 'TESTNET',
  status VARCHAR(32) NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'FAILED')),
  confirmed_at TIMESTAMPTZ,
  raw_rpc_json JSONB,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number VARCHAR(64) NOT NULL UNIQUE,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  milestone_id UUID REFERENCES milestones(id) ON DELETE SET NULL,
  freelancer_id UUID NOT NULL REFERENCES users(id),
  client_id UUID REFERENCES users(id),
  client_name VARCHAR(160) NOT NULL,
  project_title VARCHAR(200) NOT NULL,
  milestone_title VARCHAR(200) NOT NULL,
  asset_code VARCHAR(16) NOT NULL,
  amount_units BIGINT NOT NULL CHECK (amount_units > 0),
  status VARCHAR(32) NOT NULL CHECK (status IN ('DRAFT', 'AWAITING_APPROVAL', 'PAID', 'OVERDUE')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ,
  tx_hash VARCHAR(128),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  type VARCHAR(40) NOT NULL,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint VARCHAR(160) NOT NULL,
  response_status INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
