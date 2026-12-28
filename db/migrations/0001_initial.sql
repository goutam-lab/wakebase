-- WakeBase D1 Migration 0001: Initial core tables
-- All timestamps are UTC epoch seconds.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY NOT NULL,
  token_digest TEXT NOT NULL UNIQUE CHECK(length(token_digest) = 64),
  enrolled INTEGER NOT NULL,
  interval_s INTEGER NOT NULL DEFAULT 432000 CHECK(interval_s BETWEEN 86400 AND 604800),
  last_app INTEGER,
  last_probe INTEGER NOT NULL,
  last_contact INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1))
) STRICT;

CREATE TABLE IF NOT EXISTS runs (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  started INTEGER NOT NULL,
  lease_id TEXT NOT NULL,
  expires INTEGER NOT NULL,
  result TEXT NOT NULL CHECK(result IN (
    'pending', 'skipped', 'ok', 'denied', 'unexpected',
    'network', 'timeout', 'rate_limited', 'upstream', 'configuration'
  )),
  duration_ms INTEGER CHECK(duration_ms BETWEEN 0 AND 8000),
  PRIMARY KEY (project_id, day)
) STRICT;

CREATE INDEX IF NOT EXISTS runs_cleanup ON runs(started);

CREATE TRIGGER IF NOT EXISTS confirmed AFTER UPDATE OF result ON runs
WHEN NEW.result = 'ok' AND OLD.result = 'pending'
BEGIN
  UPDATE projects
  SET last_probe = max(last_probe, NEW.started + (NEW.duration_ms + 999) / 1000)
  WHERE id = NEW.project_id;
END;
