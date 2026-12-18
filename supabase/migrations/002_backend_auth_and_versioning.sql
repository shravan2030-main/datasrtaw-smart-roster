-- DataStraw Smart Roster Management System
-- Migration 002: Backend Auth, RBAC, Roster Versioning, Audit Logs, Conflict Metadata & Concurrency Control

-- 1. Enrich scheduling_conflicts with Phase 3 structured metadata columns
ALTER TABLE scheduling_conflicts
  ADD COLUMN IF NOT EXISTS required_staffing INTEGER,
  ADD COLUMN IF NOT EXISTS available_staffing INTEGER,
  ADD COLUMN IF NOT EXISTS gap_reason TEXT,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- 2. Add optimistic locking version columns to core scheduling tables
ALTER TABLE roster_periods
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE roster_assignments
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE leaves
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- 3. Application Settings singleton table
CREATE TABLE IF NOT EXISTS app_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  company_name TEXT NOT NULL DEFAULT 'DataStraw Operations Pvt. Ltd.',
  default_month SMALLINT NOT NULL DEFAULT 12 CHECK (default_month BETWEEN 1 AND 12),
  default_year INTEGER NOT NULL DEFAULT 2026 CHECK (default_year >= 2024),
  max_consecutive_work_days INTEGER NOT NULL DEFAULT 6 CHECK (max_consecutive_work_days BETWEEN 4 AND 14),
  prioritize_preferred_weekly_off BOOLEAN NOT NULL DEFAULT TRUE,
  auto_revalidate_on_leave_approval BOOLEAN NOT NULL DEFAULT TRUE,
  manager_name TEXT NOT NULL DEFAULT 'Operations Manager',
  manager_email TEXT NOT NULL DEFAULT 'ops.lead@datastraw.io',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

-- 4. Application Users & RBAC
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ops_manager', 'pod_lead', 'viewer')),
  pod_id TEXT REFERENCES pods(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role_pod ON users(role, pod_id);

-- 5. Rotating Refresh Token Sessions
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

-- 6. Immutable Roster Version Snapshots
CREATE TABLE IF NOT EXISTS roster_versions (
  id TEXT PRIMARY KEY,
  roster_period_id TEXT NOT NULL REFERENCES roster_periods(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  trigger_action TEXT NOT NULL
    CHECK (trigger_action IN ('generate', 'manual_edit', 'leave_approval', 'conflict_resolution', 'publish', 'revalidate')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  coverage_percent NUMERIC(5, 2) NOT NULL DEFAULT 100.00,
  open_critical_count INTEGER NOT NULL DEFAULT 0,
  open_high_count INTEGER NOT NULL DEFAULT 0,
  assignments_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  conflicts_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (roster_period_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_roster_versions_period ON roster_versions(roster_period_id, version_number DESC);

-- 7. Structured Immutable Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  request_id TEXT,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  pod_id TEXT REFERENCES pods(id) ON DELETE SET NULL,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

-- Attach updated_at triggers to new mutable tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_settings', 'users', 'auth_sessions']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I;', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();',
      t, t
    );
  END LOOP;
END $$;
