-- InvoicePilot Project Deletion Request Migration
-- Supports mutual agreement project deletion workflow.
-- A project can only be deleted when both employer and freelancer agree.

CREATE TABLE IF NOT EXISTS project_deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  client_agreed_at TIMESTAMPTZ,
  freelancer_agreed_at TIMESTAMPTZ,
  status VARCHAR(32) NOT NULL DEFAULT 'REQUESTED' CHECK (
    status IN ('REQUESTED', 'AGREED', 'REJECTED', 'CANCELLED')
  ),
  rejection_reason TEXT,
  rejected_at TIMESTAMPTZ,
  rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_deletion_requests_active
  ON project_deletion_requests(project_id, status)
  WHERE status IN ('REQUESTED', 'AGREED');

CREATE INDEX IF NOT EXISTS idx_project_deletion_requests_project ON project_deletion_requests(project_id);
CREATE INDEX IF NOT EXISTS idx_project_deletion_requests_requested_by ON project_deletion_requests(requested_by);
