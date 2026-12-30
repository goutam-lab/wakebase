# How a heartbeat travels

[Home](../../README.md) · [Install](../../ONBOARDING.md) · [Database ER](database.md) · [REST API](api.md) · [CLI](cli.md)

![Daily decision flow](assets/flow.png)

## System Boundaries

```mermaid
flowchart TD
    CLI["Local CLI (wakebase)"] -->|Reviewed edits| Repo["Next.js App Router Repo"]
    Repo -->|Production deploy| Route["GET /api/wakebase"]
    Cron["Vercel Cron (0 9 * * *)"] -->|Bearer CRON_SECRET| Route
    App["Server Supabase Client (wrapSupabaseClient)"] -->|Normal app queries| DB["Supabase Postgres"]
    App -->|POST /v1/activity (5m suppressed)| Worker["Cloudflare Worker"]
    Route -->|POST /v1/decision & /v1/result| Worker
    Worker --> D1["Cloudflare D1 (SQLite)"]
    Route -->|GET wakebase_probe?id=eq.1| DB
```

## Heartbeat Sequence

The CLI copies the probe into the app's route handler. Vercel calls that route. The Worker stores activity and decisions in D1. The app's own server performs the Supabase read.

```mermaid
sequenceDiagram
    participant A as App server
    participant S as Supabase
    participant C as Worker and D1
    participant V as Vercel Cron
    A->>S: Normal server query
    S-->>A: Query result
    A-->>C: Optional activity signal on success
    V->>A: Daily authenticated GET
    A->>C: Request decision
    alt Recent activity or duplicate
        C-->>A: Skip
    else Eligible
        C-->>A: Day and lease ID
        A->>S: Read sentinel ID
        A->>C: Report result and duration
    else No usable decision
        A-->>V: 503 unknown
    end
```

## Authentication & One-Time Pairing Workflow

```mermaid
sequenceDiagram
    participant O as Owner Shell
    participant W as WakeBase Worker + D1
    participant D as Developer CLI
    participant S as Supabase Sentinel
    O->>W: POST /v1/auth/register & /v1/auth/login
    W-->>O: Signed owner token (wb_usr_..., 24h TTL)
    O->>W: POST /v1/pairing/invites
    W-->>O: One-time invite (wb_pair_..., 15m TTL)
    D->>S: Probe wakebase_probe (must return ok)
    D->>W: POST /v1/pair (invite + initial_probe_ok)
    W-->>D: Project ID + single-display runtime token (wb_tok_...)
```

## HTTP calls used by the npm client

| Request | Purpose |
|---|---|
| `GET /api/wakebase` | Local app route. Bearer cron authorization. `401` if rejected, `200` for `ok`, `demo` or `skipped`, `503` on failed checks. |
| `POST /v1/pair` | Exchange an invite and initial check confirmation for a project token. |
| `POST /v1/activity` | Send a project-scoped signal without a query payload. |
| `POST /v1/decision` | Receive `skip`, `duplicate` or `pending` with lease and day. |
| `POST /v1/result` | Submit `day`, `lease_id`, coarse `result` and `duration_ms`. |
| `GET /v1/status` | Read health, timestamps and recent decisions. |
| `PATCH /v1/projects/{id}/settings` | Owner changes the interval, enabled state, or retention days. |
| `DELETE /v1/projects/{id}` | Owner confirms project deletion. |

A successful read and successful delivery of the result are separate events. The beta handler can return `ok` if the result upload failed. Confirm recorded history before using it as evidence. See [REST API Reference](api.md) for all Worker endpoints.
