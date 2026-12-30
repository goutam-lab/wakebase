-- WakeBase D1 Migration 0003: Production observability, scheduler history, and configurable retention
-- All timestamps are UTC epoch seconds.

ALTER TABLE project_configs
  ADD COLUMN log_retention_days INTEGER NOT NULL DEFAULT 30 CHECK(log_retention_days BETWEEN 7 AND 90);

CREATE TABLE IF NOT EXISTS scheduler_executions (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  executed_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('vercel_cron', 'manual_cli', 'worker_api', 'demo')),
  decision TEXT NOT NULL CHECK(decision IN ('pending', 'skipped', 'duplicate', 'ok', 'failed', 'unknown')),
  skip_reason TEXT CHECK(
    skip_reason IN ('active_app', 'within_interval', 'disabled', 'already_handled', 'lease_active')
    OR skip_reason IS NULL
  ),
  failure_reason TEXT,
  recovery_of_id TEXT,
  duration_ms INTEGER CHECK(duration_ms >= 0),
  lease_id TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS sched_exec_project_time ON scheduler_executions(project_id, executed_at DESC);
CREATE INDEX IF NOT EXISTS sched_exec_project_lease ON scheduler_executions(project_id, lease_id);
CREATE INDEX IF NOT EXISTS sched_exec_cleanup ON scheduler_executions(executed_at);

CREATE TABLE IF NOT EXISTS maintenance_executions (
  id TEXT PRIMARY KEY NOT NULL,
  executed_at INTEGER NOT NULL,
  deleted_runs INTEGER NOT NULL DEFAULT 0,
  deleted_scheduler_logs INTEGER NOT NULL DEFAULT 0,
  missed_alerts INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL CHECK(duration_ms >= 0),
  status TEXT NOT NULL CHECK(status IN ('ok', 'error'))
) STRICT;

CREATE INDEX IF NOT EXISTS maint_exec_time ON maintenance_executions(executed_at DESC);
