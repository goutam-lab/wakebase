# Changelog

All notable changes to WakeBase are documented in this file.

## [0.1.0-beta.1] - 2026-12-30

### Added
- Published public npm beta package `wakebase@0.1.0-beta.1` with zero runtime dependencies.
- Added `wakebase/client` (`wrapSupabaseClient`), `wakebase/probe`, and `wakebase/audit` exports.
- Implemented all 13 CLI commands (`init`, `doctor`, `test`, `status`, `configure`, `connect`, `disconnect`, `logs`, `audit`, `demo`, `pause`, `resume`, `remove`).
- Added Cloudflare Workers + D1 control plane (`src/cloud/*`) with `0001_initial.sql`, `0002_full_backend.sql`, and `0003_observability.sql`.
- Added production observability (`scheduler_executions`, `maintenance_executions`, failure/recovery linking, and configurable `log_retention_days`).
- Added developer documentation kit (`README.md`, `ONBOARDING.md`, `docs/wakebase/*`, `CONTRIBUTING.md`).

## [0.1.0] - 2026-12-27

### Added
- Initial 48-hour local CLI preview (`src/cli.mjs`, `src/probe.mjs`) and SQLite/D1 lease-fencing schema (`db/001.sql`, `db/claim.sql`, `db/finish.sql`, `db/sentinel.sql`).
