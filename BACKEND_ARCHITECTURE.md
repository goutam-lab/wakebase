# WakeBase Backend Architecture

## Overview
WakeBase consists of two decoupled runtime planes:
1. **Local & Deployment Plane (`src/cli.mjs`, `src/probe.mjs`, `src/client.ts`, `src/ast.ts`)**:
   - Installed into a developer's Next.js App Router repository (`app/api/wakebase/route.js` + `vercel.json`).
   - Operates standalone in **Scheduled Mode** (daily cron probe of `public.wakebase_probe`) or paired in **Activity-Aware Mode** (checks `POST /v1/decision` before probing).
   - Server-side Supabase wrapper (`wrapSupabaseClient`) reports successful queries via `POST /v1/activity` with 5-minute warm-instance suppression and non-blocking error isolation.
2. **Cloud Control Plane (`src/cloud/*` — Cloudflare Workers + Cloudflare D1)**:
   - Stateless Workers handle auth, pairing, heartbeat decisions, monitoring checks, SVG badges, and notifications.
   - Cloudflare D1 is the single source of truth for project state, 60-second distributed leases, and 14-day run history.
   - Local development and CI run the exact same SQLite/D1 SQL via `SqliteD1Adapter` (`node:sqlite`).

## Request & Heartbeat Flow
1. `POST /v1/activity`: Authenticates project bearer token (`wb_tok_...`), monotonically advances `projects.last_app`.
2. `POST /v1/decision`: Authenticates project bearer token, updates `last_contact`, and atomically executes the conditional `INSERT ... ON CONFLICT DO UPDATE` claim for the UTC day (`floor(now / 86400)`), acquiring a 60s lease only when `max(coalesce(last_app, 0), last_probe) + interval_s <= now` and no unexpired pending lease exists on `day - 1`.
3. `POST /v1/result`: Validates `day`, `lease_id`, `result`, and `duration_ms` against an unexpired `pending` row; `confirmed` trigger advances `last_probe` only when `result = 'ok'`.
