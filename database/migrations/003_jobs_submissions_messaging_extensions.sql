-- InvoicePilot Migration 003: employer-created jobs, submission files, messaging,
-- mutual deadline extensions, and review-window tracking.
-- Rules:
--   1. Reuse existing projects/milestones/deliverables/disputes tables instead of duplicating them.
--   2. Monetary amounts remain BIGINT integer base units.
--   3. Wallet private keys are never stored; only public addresses and uploaded file metadata.

-- ---------------------------------------------------------------------------
-- PROJECTS: employer-created job acceptance
-- ---------------------------------------------------------------------------
ALTER TABLE projects ADD COLUMN IF NOT EXISTS freelancer_accepted_at TIMESTAMPTZ;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS job_origin VARCHAR(32) NOT NULL DEFAULT 'FREELANCER_PROPOSED';

CREATE INDEX IF NOT EXISTS idx_projects_freelancer_accepted ON projects (freelancer_id, freelancer_accepted_at);

-- ---------------------------------------------------------------------------
-- MILESTONES: explicit employer review window
-- ---------------------------------------------------------------------------
ALTER TABLE milestones ADD COLUMN IF NOT EXISTS review_window_expires_at TIMESTAMPTZ;
ALTER TABLE milestones ADD COLUMN IF NOT EXISTS review_window_notified_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- DELIVERABLES (submissions): links, notes and review status
-- ---------------------------------------------------------------------------
ALTER TABLE deliverables ADD COLUMN IF NOT EXISTS repo_url TEXT;
ALTER TABLE deliverables ADD COLUMN IF NOT EXISTS deploy_url TEXT;
ALTER TABLE deliverables ADD COLUMN IF NOT EXISTS completion_notes TEXT;
ALTER TABLE deliverables ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'SUBMITTED';
ALTER TABLE deliverables ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'deliverables_status_check'
  ) THEN
    ALTER TABLE deliverables ADD CONSTRAINT deliverables_status_check
      CHECK (status IN ('SUBMITTED', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- SUBMISSION FILES: authorized, hashed upload metadata (never stored on-chain)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS submission_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deliverable_id UUID REFERENCES deliverables(id) ON DELETE CASCADE,
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  original_name VARCHAR(255) NOT NULL,
  stored_name VARCHAR(255) NOT NULL UNIQUE,
  storage_key TEXT NOT NULL,
  mime_type VARCHAR(127) NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  sha256 VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_submission_files_deliverable ON submission_files (deliverable_id);
CREATE INDEX IF NOT EXISTS idx_submission_files_milestone ON submission_files (milestone_id);
CREATE INDEX IF NOT EXISTS idx_submission_files_project ON submission_files (project_id);

-- ---------------------------------------------------------------------------
-- GENERAL MESSAGING: one conversation per employer/freelancer wallet pair
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_key VARCHAR(140) NOT NULL UNIQUE,
  participant_a_wallet VARCHAR(64) NOT NULL,
  participant_b_wallet VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_a ON conversations (participant_a_wallet);
CREATE INDEX IF NOT EXISTS idx_conversations_b ON conversations (participant_b_wallet);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_wallet VARCHAR(64) NOT NULL,
  body TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages (conversation_id) WHERE read_at IS NULL;

-- ---------------------------------------------------------------------------
-- MUTUAL DEADLINE EXTENSIONS (contract extend_deadline requires both wallets)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deadline_extensions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  old_deadline_at TIMESTAMPTZ NOT NULL,
  new_deadline_at TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'AGREED', 'REJECTED', 'EXECUTED', 'CANCELLED')),
  freelancer_accepted_at TIMESTAMPTZ,
  client_accepted_at TIMESTAMPTZ,
  signed_xdr TEXT,
  signed_by_wallets JSONB NOT NULL DEFAULT '[]'::jsonb,
  onchain_tx_hash VARCHAR(128) UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deadline_extensions_milestone ON deadline_extensions (milestone_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_deadline_extensions_open
  ON deadline_extensions (milestone_id) WHERE status IN ('PENDING', 'AGREED');

-- ---------------------------------------------------------------------------
-- NOTIFICATIONS: index for fast per-user feeds
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC);
