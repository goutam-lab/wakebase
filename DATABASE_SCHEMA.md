# WakeBase Database Schema (Cloudflare D1 / SQLite)

All timestamps are UTC epoch seconds (`INTEGER`). Migrations live in `db/migrations/`.

## Core Tables (`0001_initial.sql`)
- `projects`: `id (PK)`, `token_digest (UNIQUE, 64-char SHA-256)`, `enrolled`, `interval_s (86400..604800)`, `last_app`, `last_probe`, `last_contact`, `enabled`.
- `runs`: Composite PK `(project_id, day)`, `started`, `lease_id`, `expires`, `result`, `duration_ms`. Indexed by `runs_cleanup(started)` for bounded 200-row retention cleanup.
- Trigger `confirmed`: Advances `projects.last_probe` only when `runs.result` transitions from `'pending'` to `'ok'`.

## Extended Backend Tables (`0002_full_backend.sql`)
- `users`: Owner accounts (`id`, `email UNIQUE`, `password_hash` PBKDF2-SHA256, `created_at`).
- `project_memberships`: Composite PK `(project_id, user_id)`, `role ('owner'|'maintainer'|'viewer')`, indexed by `memberships_user(user_id, project_id)`.
- `project_configs`: `project_id (PK)`, `name`, `supabase_host`, `cron_schedule`, `demo_mode`, `retry_max_attempts`, `retry_base_delay_ms`, `timeout_ms`, `updated_at`.
- `runtime_tokens`: `id (PK)`, `project_id`, `token_digest (UNIQUE)`, `label`, `created_at`, `expires_at`, `revoked_at`, `last_used_at`. Indexed by `runtime_tokens_project(project_id, revoked_at)`.
- `pairing_requests`: One-time invites (`id (PK)`, `owner_id`, `invite_digest (UNIQUE)`, `project_name`, `interval_s`, `created_at`, `expires_at`, `used_at`, `project_id`).
- `monitoring_checks`: `id (PK)`, `project_id`, `checked_at`, `health_status`, `outcome`, `latency_ms`, `source`. Indexed by `monitoring_project_time(project_id, checked_at DESC)` for cursor pagination.
- `notification_preferences`: `project_id (PK)`, `email_enabled`, `email_target_enc` (AES-256-GCM), `discord_enabled`, `discord_webhook_enc` (AES-256-GCM), `cooldown_s`, `failure_threshold`, `notify_on_recovery`.
- `notification_deliveries`: `id (PK)`, `project_id`, `channel`, `event_type`, `dedup_key`, `status`, `attempts`, `last_error`, `created_at`, `sent_at`. Unique index `notif_dedup(project_id, dedup_key)`.
- `audit_events`: `id (PK)`, `project_id`, `actor_id`, `action`, `outcome`, `meta_json`, `created_at`. Indexed by `audit_project_time(project_id, created_at DESC)`.
