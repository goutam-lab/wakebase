# WakeBase Cloud REST API (`/v1`)

Machine-readable OpenAPI 3.1 spec is served at `GET /v1/openapi.json`.
All error responses use:
```json
{ "error": { "code": "string", "message": "string", "request_id": "req_..." } }
```

## Public Endpoints
- `GET /v1/health` → `200 { ok: true, time }`
- `GET /v1/openapi.json` → `200` OpenAPI 3.1 JSON
- `GET /v1/projects/:id/badge.svg` → `200` SVG health badge (`verified` | `degraded` | `failed` | `unknown`)
- `POST /v1/auth/register` `{ email, password }` → `201 { user_id, email }`
- `POST /v1/auth/login` `{ email, password }` → `200 { token, user_id, email, expires_at }`
- `POST /v1/pair` `{ invite_code, initial_probe_ok, supabase_url? }` → `201 { project_id, project_token, name, interval_s }`

## Project Runtime Endpoints (`Authorization: Bearer wb_tok_...`)
- `POST /v1/activity` (empty body) → `204`
- `POST /v1/decision` (empty body) → `200 { status: "pending"|"skip"|"duplicate", day, ... }`
- `POST /v1/result` `{ day, lease_id, result, duration_ms }` → `204` or `409`
- `GET /v1/status` → `200` `ProjectStatusSnapshot`

## Owner Management Endpoints (`Authorization: Bearer wb_usr_...`)
- `POST /v1/pairing/invites` `{ project_name, interval_s? }` → `201 { invite_id, invite_code, expires_at }`
- `GET /v1/stats` & `GET /v1/projects` → `200` `DashboardSummary` (2 SQL queries)
- `GET /v1/projects/:id` → `200` `ProjectStatusSnapshot`
- `PATCH /v1/projects/:id/settings` `{ interval_s?, enabled?, name?, demo_mode? }` → `200 { updated: true }`
- `POST /v1/projects/:id/tokens` `{ label?, revoke_existing? }` → `201 { token_id, project_token }`
- `DELETE /v1/projects/:id/tokens/:tokenId` → `204`
- `GET /v1/projects/:id/monitoring?limit=20&cursor=...&status=...` → `200 { items, next_cursor }`
- `GET /v1/projects/:id/notifications` → `200 { preferences, deliveries }`
- `PUT /v1/projects/:id/notifications` → `200 { updated: true }`
- `GET /v1/projects/:id/export` → `200` JSON export
- `DELETE /v1/projects/:id` `{ confirm: true }` → `204`
