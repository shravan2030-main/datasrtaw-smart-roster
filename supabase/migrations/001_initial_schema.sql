-- DataStraw Smart Roster Management System
-- PostgreSQL / Supabase Relational Schema (Migration 001)
-- Note: Entity IDs are generated in application/backend code via node:crypto randomUUID(),
-- avoiding superuser-restricted CREATE EXTENSION requirements on managed RDS roles.

-- Automatic updated_at trigger function
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Operational Pods
CREATE TABLE IF NOT EXISTS pods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  lead_employee_id TEXT, -- FK added after employees table exists
  color TEXT NOT NULL DEFAULT '#4f46e5',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Employees
CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  employee_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  pod_id TEXT REFERENCES pods(id) ON DELETE SET NULL,
  designation TEXT NOT NULL,
  employment_status TEXT NOT NULL DEFAULT 'active'
    CHECK (employment_status IN ('active', 'inactive', 'on_notice')),
  preferred_weekly_off SMALLINT CHECK (preferred_weekly_off BETWEEN 0 AND 6),
  joining_date DATE NOT NULL,
  public_holiday_available BOOLEAN NOT NULL DEFAULT FALSE,
  restricted_days_of_week SMALLINT[] NOT NULL DEFAULT '{}',
  availability_notes TEXT NOT NULL DEFAULT '',
  comp_off_balance INTEGER NOT NULL DEFAULT 0 CHECK (comp_off_balance >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Resolve circular pod lead FK
ALTER TABLE pods
  DROP CONSTRAINT IF EXISTS fk_pods_lead_employee,
  ADD CONSTRAINT fk_pods_lead_employee
  FOREIGN KEY (lead_employee_id) REFERENCES employees(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_employees_pod_id ON employees(pod_id);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(employment_status);

-- 3. Brands
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  brand_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  pod_id TEXT REFERENCES pods(id) ON DELETE SET NULL,
  tier TEXT NOT NULL DEFAULT 'standard'
    CHECK (tier IN ('enterprise', 'growth', 'standard')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_brands_pod_id ON brands(pod_id);

-- 4. Operational Processes
CREATE TABLE IF NOT EXISTS processes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  default_calendar TEXT NOT NULL DEFAULT 'MON_SAT_EXCL_HOLIDAYS'
    CHECK (default_calendar IN ('365_DAYS', 'DAILY_EXCL_HOLIDAYS', 'MON_SAT_EXCL_HOLIDAYS')),
  default_min_staffing INTEGER NOT NULL DEFAULT 1 CHECK (default_min_staffing >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Employee <-> Brand Assignments (Many-to-Many)
CREATE TABLE IF NOT EXISTS employee_brand_assignments (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  role_type TEXT NOT NULL DEFAULT 'dedicated'
    CHECK (role_type IN ('dedicated', 'shared', 'backup')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, brand_id)
);

CREATE INDEX IF NOT EXISTS idx_eba_employee_id ON employee_brand_assignments(employee_id);
CREATE INDEX IF NOT EXISTS idx_eba_brand_id ON employee_brand_assignments(brand_id);

-- 6. Employee <-> Process Assignments (Many-to-Many, optionally scoped to a specific Brand)
CREATE TABLE IF NOT EXISTS employee_process_assignments (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  process_id TEXT NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
  brand_id TEXT REFERENCES brands(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_epa_unique_scope
  ON employee_process_assignments(employee_id, process_id, COALESCE(brand_id, '__ALL__'));
CREATE INDEX IF NOT EXISTS idx_epa_process_id ON employee_process_assignments(process_id);

-- 7. Brand <-> Process Operating Rules
CREATE TABLE IF NOT EXISTS brand_process_rules (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  process_id TEXT NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
  operating_calendar TEXT NOT NULL
    CHECK (operating_calendar IN ('365_DAYS', 'DAILY_EXCL_HOLIDAYS', 'MON_SAT_EXCL_HOLIDAYS')),
  min_daily_staffing INTEGER NOT NULL DEFAULT 1 CHECK (min_daily_staffing >= 1),
  day_of_week_min_override JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (brand_id, process_id)
);

CREATE INDEX IF NOT EXISTS idx_bpr_brand_id ON brand_process_rules(brand_id);
CREATE INDEX IF NOT EXISTS idx_bpr_process_id ON brand_process_rules(process_id);

-- 8. Employee Date-Specific Availability Overrides
CREATE TABLE IF NOT EXISTS employee_availability (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('unavailable', 'available_override', 'comp_off')),
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, date)
);

CREATE INDEX IF NOT EXISTS idx_ea_emp_date ON employee_availability(employee_id, date);

-- 9. Leaves
CREATE TABLE IF NOT EXISTS leaves (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL
    CHECK (leave_type IN ('planned', 'casual', 'sick', 'comp_off', 'emergency')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL CHECK (end_date >= start_date),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reason TEXT NOT NULL DEFAULT '',
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leaves_employee_id ON leaves(employee_id);
CREATE INDEX IF NOT EXISTS idx_leaves_dates ON leaves(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_leaves_status ON leaves(status);

-- 10. Public Holidays
CREATE TABLE IF NOT EXISTS public_holidays (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_national BOOLEAN NOT NULL DEFAULT TRUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Roster Periods
CREATE TABLE IF NOT EXISTS roster_periods (
  id TEXT PRIMARY KEY,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year INTEGER NOT NULL CHECK (year >= 2024),
  scope TEXT NOT NULL DEFAULT 'company' CHECK (scope IN ('company', 'pod')),
  pod_id TEXT REFERENCES pods(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'validated', 'published')),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_roster_periods_ym ON roster_periods(year, month);

-- 12. Roster Assignments (One row per employee per date within a roster period)
CREATE TABLE IF NOT EXISTS roster_assignments (
  id TEXT PRIMARY KEY,
  roster_period_id TEXT NOT NULL REFERENCES roster_periods(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('working', 'weekly_off', 'leave', 'public_holiday', 'comp_off', 'unassigned')),
  allocations JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_manual_override BOOLEAN NOT NULL DEFAULT FALSE,
  override_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (roster_period_id, employee_id, date)
);

CREATE INDEX IF NOT EXISTS idx_ra_period_date ON roster_assignments(roster_period_id, date);
CREATE INDEX IF NOT EXISTS idx_ra_employee_date ON roster_assignments(employee_id, date);

-- 13. Scheduling Conflicts
CREATE TABLE IF NOT EXISTS scheduling_conflicts (
  id TEXT PRIMARY KEY,
  roster_period_id TEXT NOT NULL REFERENCES roster_periods(id) ON DELETE CASCADE,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  type TEXT NOT NULL CHECK (type IN (
    'no_available_employee',
    'insufficient_staffing',
    'assigned_on_leave',
    'assigned_on_weekly_off',
    'overlapping_incompatible',
    'multi_brand_gap',
    'rule_violation',
    'preference_violated'
  )),
  date DATE NOT NULL,
  brand_id TEXT REFERENCES brands(id) ON DELETE CASCADE,
  process_id TEXT REFERENCES processes(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  suggested_resolution TEXT NOT NULL,
  recommended_employee_ids TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'acknowledged')),
  resolution_note TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sc_period_severity ON scheduling_conflicts(roster_period_id, severity, status);
CREATE INDEX IF NOT EXISTS idx_sc_date ON scheduling_conflicts(date);

-- 14. Audit / Change Logs
CREATE TABLE IF NOT EXISTS roster_change_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  affected_date DATE,
  affected_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  affected_brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Attach updated_at triggers across tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pods', 'employees', 'brands', 'processes',
    'employee_brand_assignments', 'employee_process_assignments',
    'brand_process_rules', 'employee_availability', 'leaves',
    'public_holidays', 'roster_periods', 'roster_assignments',
    'scheduling_conflicts', 'roster_change_logs'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I;', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();',
      t, t
    );
  END LOOP;
END $$;
