PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS nonprofits (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  nonprofit_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('CASE_WORKER', 'PROGRAM_MANAGER', 'FINANCE')),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (id, nonprofit_id),
  FOREIGN KEY (nonprofit_id) REFERENCES nonprofits (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  nonprofit_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TEXT NOT NULL,
  UNIQUE (id, nonprofit_id),
  UNIQUE (nonprofit_id, email),
  FOREIGN KEY (nonprofit_id) REFERENCES nonprofits (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS funding_sources (
  id TEXT PRIMARY KEY,
  nonprofit_id TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  allocation_cents INTEGER NOT NULL CHECK (allocation_cents > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (id, nonprofit_id),
  UNIQUE (nonprofit_id, code),
  FOREIGN KEY (nonprofit_id) REFERENCES nonprofits (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS assistance_requests (
  id TEXT PRIMARY KEY,
  nonprofit_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  funding_source_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  purpose TEXT NOT NULL CHECK (length(trim(purpose)) > 0 AND length(purpose) <= 500),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'PAID')),
  created_by_staff_id TEXT NOT NULL,
  approved_by_staff_id TEXT,
  approved_at TEXT,
  rejected_by_staff_id TEXT,
  rejected_at TEXT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(rejection_reason) <= 500),
  paid_by_staff_id TEXT,
  paid_at TEXT,
  payment_reference TEXT CHECK (payment_reference IS NULL OR length(payment_reference) <= 100),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (nonprofit_id) REFERENCES nonprofits (id) ON DELETE RESTRICT,
  FOREIGN KEY (participant_id, nonprofit_id) REFERENCES participants (id, nonprofit_id) ON DELETE RESTRICT,
  FOREIGN KEY (funding_source_id, nonprofit_id) REFERENCES funding_sources (id, nonprofit_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_staff_id, nonprofit_id) REFERENCES staff (id, nonprofit_id) ON DELETE RESTRICT,
  FOREIGN KEY (approved_by_staff_id, nonprofit_id) REFERENCES staff (id, nonprofit_id) ON DELETE RESTRICT,
  FOREIGN KEY (rejected_by_staff_id, nonprofit_id) REFERENCES staff (id, nonprofit_id) ON DELETE RESTRICT,
  FOREIGN KEY (paid_by_staff_id, nonprofit_id) REFERENCES staff (id, nonprofit_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  nonprofit_id TEXT NOT NULL,
  actor_staff_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('CREATE', 'APPROVE', 'REJECT', 'PAY')),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('assistance_request')),
  entity_id TEXT NOT NULL,
  before_state TEXT,
  after_state TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (nonprofit_id) REFERENCES nonprofits (id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_staff_id, nonprofit_id) REFERENCES staff (id, nonprofit_id) ON DELETE RESTRICT
);

-- Indexes for tenant-scoped queries and funding aggregation
CREATE INDEX IF NOT EXISTS idx_staff_nonprofit ON staff (nonprofit_id);
CREATE INDEX IF NOT EXISTS idx_participants_nonprofit ON participants (nonprofit_id);
CREATE INDEX IF NOT EXISTS idx_funding_sources_nonprofit ON funding_sources (nonprofit_id);
CREATE INDEX IF NOT EXISTS idx_requests_nonprofit_status ON assistance_requests (nonprofit_id, status);
CREATE INDEX IF NOT EXISTS idx_requests_fund_status ON assistance_requests (nonprofit_id, funding_source_id, status);
CREATE INDEX IF NOT EXISTS idx_requests_participant ON assistance_requests (nonprofit_id, participant_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs (nonprofit_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_correlation ON audit_logs (correlation_id);

-- Prevent mutation of immutable assistance request columns after creation (BR-003, DB-004)
CREATE TRIGGER IF NOT EXISTS trg_assistance_requests_immutable
BEFORE UPDATE OF nonprofit_id, participant_id, funding_source_id, amount_cents, purpose, created_by_staff_id, created_at
ON assistance_requests
BEGIN
  SELECT RAISE(ABORT, 'Immutable assistance_request fields cannot be modified');
END;
