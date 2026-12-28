-- WakeBase D1 Migration 0002: Full backend normalized schema
-- All timestamps are UTC epoch seconds.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS project_memberships (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner', 'maintainer', 'viewer')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS memberships_user ON project_memberships(user_id, project_id);

CREATE TABLE IF NOT EXISTS project_configs (
  project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  supabase_host TEXT,
  cron_schedule TEXT NOT NULL DEFAULT '0 9 * * *',
  demo_mode INTEGER NOT NULL DEFAULT 0 CHECK(demo_mode IN (0, 1)),
  retry_max_attempts INTEGER NOT NULL DEFAULT 2 CHECK(retry_max_attempts BETWEEN 1 AND 4),
  retry_base_delay_ms INTEGER NOT NULL DEFAULT 100 CHECK(retry_base_delay_ms BETWEEN 50 AND 1000),
  timeout_ms INTEGER NOT NULL DEFAULT 3000 CHECK(timeout_ms BETWEEN 500 AND 5000),
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS runtime_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  token_digest TEXT NOT NULL UNIQUE CHECK(length(token_digest) = 64),
  label TEXT NOT NULL DEFAULT 'default',
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  last_used_at INTEGER
) STRICT;

CREATE INDEX IF NOT EXISTS runtime_tokens_project ON runtime_tokens(project_id, revoked_at);

CREATE TABLE IF NOT EXISTS pairing_requests (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_digest TEXT NOT NULL UNIQUE CHECK(length(invite_digest) = 64),
  project_name TEXT NOT NULL,
  interval_s INTEGER NOT NULL DEFAULT 432000 CHECK(interval_s BETWEEN 86400 AND 604800),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL
) STRICT;

CREATE INDEX IF NOT EXISTS pairing_owner ON pairing_requests(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS monitoring_checks (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  checked_at INTEGER NOT NULL,
  health_status TEXT NOT NULL CHECK(health_status IN ('verified', 'degraded', 'failed', 'unknown')),
  outcome TEXT NOT NULL,
  latency_ms INTEGER CHECK(latency_ms >= 0),
  source TEXT NOT NULL CHECK(source IN ('cron', 'manual', 'api_monitor', 'demo'))
) STRICT;

CREATE INDEX IF NOT EXISTS monitoring_project_time ON monitoring_checks(project_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS notification_preferences (
  project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email_enabled INTEGER NOT NULL DEFAULT 0 CHECK(email_enabled IN (0, 1)),
  email_target_enc TEXT,
  discord_enabled INTEGER NOT NULL DEFAULT 0 CHECK(discord_enabled IN (0, 1)),
  discord_webhook_enc TEXT,
  cooldown_s INTEGER NOT NULL DEFAULT 3600 CHECK(cooldown_s BETWEEN 60 AND 86400),
  failure_threshold INTEGER NOT NULL DEFAULT 1 CHECK(failure_threshold BETWEEN 1 AND 10),
  notify_on_recovery INTEGER NOT NULL DEFAULT 1 CHECK(notify_on_recovery IN (0, 1)),
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('email', 'discord')),
  event_type TEXT NOT NULL CHECK(event_type IN ('failure', 'missed_run', 'recovery')),
  dedup_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('sent', 'failed', 'suppressed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS notif_dedup ON notification_deliveries(project_id, dedup_key);
CREATE INDEX IF NOT EXISTS notif_project_time ON notification_deliveries(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  actor_id TEXT,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('ok', 'denied', 'error')),
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS audit_project_time ON audit_events(project_id, created_at DESC);
