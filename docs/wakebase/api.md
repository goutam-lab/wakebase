# REST API Reference (`/v1`)

[Home](../../README.md) · [Architecture](architecture.md) · [Database ER](database.md) · [CLI](cli.md)

The Cloudflare Worker (`src/cloud/router.ts`) exposes a versioned `/v1/*` JSON API and serves an OpenAPI 3.1 document at `GET /v1/openapi.json`.

## Authentication & Error Format

- **Project Runtime Token** (`Authorization: Bearer wb_tok_...`): Scoped to a single project.
- **Owner Session Token** (`Authorization: Bearer wb_usr_...`): HMAC-SHA256 signed, 24h TTL.
- **Error Envelope**:
```json
{ "error": { "code": "unauthorized", "message": "Missing or invalid project token", "request_id": "req_a1b2c3d4" } }
```

## Public & Auth Endpoints

| Method & Path | Auth | Request Body | Responses |
|---|---|---|---|
| `GET /v1/health` | None | — | `200 { ok: true, time }` |
| `GET /v1/openapi.json` | None | — | `200` OpenAPI 3.1 JSON |
| `GET /v1/projects/:id/badge.svg` | None | — | `200` `image/svg+xml` (`verified`, `degraded`, `failed`, `unknown`) |
| `POST /v1/auth/register` | None | `{ email, password }` (min 10 chars) | `201 { user_id, email }`, `409` |
| `POST /v1/auth/login` | None | `{ email, password }` | `200 { token, user_id, email, expires_at }`, `401` |
| `POST /v1/pair` | Invite | `{ invite_code, initial_probe_ok, supabase_url? }` | `201 { project_id, project_token, name, interval_s }` |

## Project Runtime Endpoints (`Bearer wb_tok_...`)

| Method & Path | Request Body | Responses |
|---|---|---|
| `POST /v1/activity` | *(empty)* | `204` (monotonically advances `last_app`) |
| `POST /v1/decision` | *(empty)* | `200 { status: "pending"|"skip"|"duplicate", day, ... }` |
| `POST /v1/result` | `{ day, lease_id, result, duration_ms }` | `204` accepted, `409` stale/duplicate lease |
| `GET /v1/status` | — | `200` `ProjectStatusSnapshot` (up to 14 days of runs) |

## Owner Management Endpoints (`Bearer wb_usr_...`)

| Method & Path | Purpose | Responses |
|---|---|---|
| `POST /v1/pairing/invites` | Create one-time `wb_pair_...` invite | `201 { invite_id, invite_code, expires_at }` |
| `GET /v1/stats`, `GET /v1/projects` | Owner dashboard aggregate stats (2 SQL queries) | `200` `DashboardSummary` |
| `GET /v1/projects/:id` | Single project status snapshot | `200` `ProjectStatusSnapshot`, `403` |
| `PATCH /v1/projects/:id/settings` | Update `interval_s`, `enabled`, `name`, `demo_mode`, `log_retention_days` | `200 { updated: true }` |
| `POST /v1/projects/:id/tokens` | Issue/rotate project runtime token | `201 { token_id, project_token }` |
| `DELETE /v1/projects/:id/tokens/:tokenId` | Revoke a project runtime token | `204` |
| `GET /v1/projects/:id/monitoring` | Cursor-paginated checks (`limit`, `cursor`, `status`) | `200 { items, next_cursor }` |
| `GET /v1/projects/:id/executions` | Cursor-paginated scheduler executions (`decision`, `source`) | `200 { items, next_cursor }` |
| `GET /v1/projects/:id/recoveries` | Cursor-paginated failure & recovery history | `200 { items, next_cursor }` |
| `GET /v1/maintenance` | Cursor-paginated Cloudflare maintenance runs | `200 { items, next_cursor }` |
| `GET / PUT /v1/projects/:id/notifications` | Read or update encrypted email/Discord preferences | `200` |
| `GET /v1/projects/:id/export` | Export project metadata, runs, checks, and audit events | `200` |
| `DELETE /v1/projects/:id` | Cascade delete project (`{ confirm: true }`) | `204` |
