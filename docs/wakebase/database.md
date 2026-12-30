# Database Schema & ER Diagram

[Home](../../README.md) · [Architecture](architecture.md) · [REST API](api.md) · [Privacy](privacy.md)

WakeBase Cloud uses **Cloudflare D1** (`STRICT` SQLite tables, UTC integer epoch seconds). Migrations live in `db/migrations/` (`0001_initial.sql`, `0002_full_backend.sql`, `0003_observability.sql`).

## Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ project_memberships : "has"
    users ||--o{ pairing_requests : "issues"
    projects ||--o{ project_memberships : "scoped to"
    projects ||--|| project_configs : "configured by"
    projects ||--o{ runtime_tokens : "authenticates via"
    projects ||--o{ runs : "tracks daily"
    projects ||--o{ monitoring_checks : "records"
    projects ||--o{ scheduler_executions : "logs"
    projects ||--|| notification_preferences : "alerts via"
    projects ||--o{ notification_deliveries : "dispatches"
    projects ||--o{ audit_events : "audits"

    projects {
        TEXT id PK
        TEXT token_digest UK
        INTEGER enrolled
        INTEGER interval_s
        INTEGER last_app
        INTEGER last_probe
        INTEGER last_contact
        INTEGER enabled
    }
    runs {
        TEXT project_id PK
        INTEGER day PK
        INTEGER started
        TEXT lease_id
        INTEGER expires
        TEXT result
        INTEGER duration_ms
    }
    scheduler_executions {
        TEXT id PK
        TEXT project_id FK
        INTEGER executed_at
        TEXT source
        TEXT decision
        TEXT skip_reason
        TEXT failure_reason
        TEXT recovery_of_id
        INTEGER duration_ms
    }
    maintenance_executions {
        TEXT id PK
        INTEGER executed_at
        INTEGER deleted_runs
        INTEGER deleted_scheduler_logs
        INTEGER missed_alerts
        INTEGER duration_ms
        TEXT status
    }
```

## Indexes & Query Discipline

- **Composite Primary Keys & Indexes**:
  - `runs(project_id, day)` + `runs_cleanup(started)` for 14-day bounded 200-row cleanup.
  - `monitoring_project_time(project_id, checked_at DESC)` for cursor-paginated checks.
  - `sched_exec_project_time(project_id, executed_at DESC)` and `sched_exec_cleanup(executed_at)` for configurable 7–90 day log retention.
  - `notif_dedup(project_id, dedup_key)` unique index for cooldown deduplication.
- **Zero N+1**: Owner dashboard aggregation (`getOwnerDashboardStats`) executes **2 SQL queries** across 1, 10, 50, or 10,000 projects.
