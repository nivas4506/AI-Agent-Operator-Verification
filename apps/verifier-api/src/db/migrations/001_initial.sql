-- Initial PostgreSQL Schema for AI Agent Operator Verification
-- Covers SET-01..06, REG-01..07, DEC-01..06, SEC-01..07, DEM-01..05

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('prod', 'staging', 'test', 'dev')),
  allowed_origins JSONB NOT NULL DEFAULT '[]',
  trusted_proxies JSONB NOT NULL DEFAULT '[]',
  assessment_retention_days INTEGER NOT NULL DEFAULT 30,
  audit_retention_days INTEGER NOT NULL DEFAULT 90,
  rate_limit_rps INTEGER NOT NULL DEFAULT 200,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, name, environment)
);

CREATE TABLE IF NOT EXISTS route_policies (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES applications(id),
  route_pattern TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_class TEXT NOT NULL,
  critical_fields JSONB NOT NULL DEFAULT '["@method","@authority","@target-uri"]',
  requires_body_digest BOOLEAN NOT NULL DEFAULT FALSE,
  policy_version TEXT NOT NULL DEFAULT 'read.1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, route_pattern)
);

CREATE TABLE IF NOT EXISTS app_credentials (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  app_id TEXT REFERENCES applications(id),
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  scopes JSONB NOT NULL DEFAULT '["submit","read"]',
  status TEXT NOT NULL CHECK (status IN ('active', 'rotating', 'revoked')),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id), -- NULL = public operator
  slug TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, slug)
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id),
  slug TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (operator_id, slug)
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id), -- NULL = public profile
  app_id TEXT REFERENCES applications(id),
  environment TEXT,
  operator_id TEXT NOT NULL REFERENCES operators(id),
  product_id TEXT REFERENCES products(id),
  execution_mode TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending', 'published', 'suspended', 'retired')),
  active_revision INTEGER,
  is_crawler_excluded BOOLEAN NOT NULL DEFAULT FALSE,
  is_exclusive BOOLEAN NOT NULL DEFAULT FALSE,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profile_revisions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  revision INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'superseded')),
  config JSONB NOT NULL,
  citations JSONB NOT NULL DEFAULT '[]',
  proposed_by TEXT NOT NULL,
  proposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT,
  UNIQUE (profile_id, revision)
);

CREATE TABLE IF NOT EXISTS origin_challenges (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  operator_id TEXT NOT NULL REFERENCES operators(id),
  origin TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'expired', 'rejected')),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  reviewer TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trust_sources (
  id TEXT PRIMARY KEY,
  source_name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('https_directory', 'ip_ranges', 'dns_suffix')),
  origin_url TEXT NOT NULL,
  refresh_interval_sec INTEGER NOT NULL DEFAULT 3600,
  hard_expiry_sec INTEGER NOT NULL DEFAULT 21600,
  current_revision TEXT NOT NULL DEFAULT '0',
  payload JSONB NOT NULL DEFAULT '{}',
  last_refreshed_at TIMESTAMPTZ,
  next_refresh_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  last_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('healthy', 'stale', 'expired', 'quarantined', 'pending')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS revoked_keys (
  key_id TEXT NOT NULL,
  signer TEXT NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason TEXT NOT NULL,
  PRIMARY KEY (signer, key_id)
);

CREATE TABLE IF NOT EXISTS intermediary_mappings (
  id TEXT PRIMARY KEY,
  represented_operator_id TEXT NOT NULL REFERENCES operators(id),
  signer_operator_id TEXT NOT NULL REFERENCES operators(id),
  app_id TEXT REFERENCES applications(id),
  route_pattern TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
  approved_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assessments (
  assessment_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  app_id TEXT NOT NULL REFERENCES applications(id),
  environment TEXT NOT NULL,
  request_id TEXT NOT NULL,
  idempotency_key TEXT,
  request_fingerprint TEXT,
  observed_at TIMESTAMPTZ NOT NULL,
  assessed_at TIMESTAMPTZ NOT NULL,
  action TEXT NOT NULL,
  resource_class TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('direct_api', 'ingress_ref')),
  traffic_class TEXT NOT NULL DEFAULT 'live' CHECK (traffic_class IN ('live', 'controlled', 'synthetic')),
  identity JSONB NOT NULL,
  reason TEXT NOT NULL,
  summary TEXT NOT NULL,
  checks JSONB NOT NULL,
  binding JSONB NOT NULL,
  findings JSONB NOT NULL DEFAULT '[]',
  limitations JSONB NOT NULL DEFAULT '[]',
  versions JSONB NOT NULL,
  latency_ms INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  UNIQUE (org_id, app_id, environment, request_id)
);

CREATE INDEX IF NOT EXISTS idx_assessments_lookup
  ON assessments (org_id, app_id, environment, assessed_at DESC, assessment_id);

CREATE INDEX IF NOT EXISTS idx_assessments_expiry
  ON assessments (expires_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS findings (
  finding_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  app_id TEXT NOT NULL REFERENCES applications(id),
  environment TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed')),
  owner TEXT,
  last_reason TEXT,
  event_count INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, app_id, environment, profile_id, reason, window_start)
);

CREATE TABLE IF NOT EXISTS finding_events (
  id TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings(finding_id),
  assessment_id TEXT NOT NULL REFERENCES assessments(assessment_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  reason TEXT,
  details JSONB NOT NULL DEFAULT '{}',
  prev_hash TEXT,
  entry_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- Restricted Demo Store (DEM-01..05) — isolated from verifier assessments
CREATE TABLE IF NOT EXISTS demo_runs (
  run_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS demo_item_codes (
  code_hash TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES demo_runs(run_id),
  item_slug TEXT NOT NULL,
  price_inr INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  assessment_id TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
