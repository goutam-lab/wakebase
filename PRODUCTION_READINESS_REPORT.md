# WakeBase Live Service Configuration & Production Readiness Report

**Date:** 2026-12-28

## 1. External Services & Credentials Required

| Service | Dashboard URL | Purpose | Env Vars / Secrets | Permissions | Mandatory? | Free Tier |
|---|---|---|---|---|---|---|
| **Supabase** | https://supabase.com/dashboard | Hosts `public.wakebase_probe` sentinel table | `WAKEBASE_URL`, `WAKEBASE_PUBLISHABLE_KEY` | `anon` `SELECT (id)` only on `wakebase_probe` where `id=1` | **Mandatory** | Yes |
| **Vercel** | https://vercel.com/dashboard | Hosts Next.js app & daily `09:00 UTC` cron | `CRON_SECRET`, `WAKEBASE_URL`, `WAKEBASE_PUBLISHABLE_KEY`, *(opt)* `WAKEBASE_CLOUD_URL`, `WAKEBASE_PROJECT_TOKEN` | Server-only env vars | **Mandatory** | Yes (Hobby: 1 cron/day) |
| **Cloudflare Workers & D1** | https://dash.cloudflare.com | Activity-aware decision engine, state & history | `SIGNING_SECRET`, `MASTER_KEY_HEX`, D1 binding `DB` | Workers & D1 write access via `wrangler login` | Optional (required for Activity-Aware mode) | Yes |
| **Resend** | https://resend.com/api-keys | Email failure/recovery/missed-run alerts | `RESEND_API_KEY` | Send-only API key | Optional | Yes |
| **Discord** | https://discord.com/developers/docs/resources/webhook | Discord channel alerts | Per-project encrypted webhook URL via API | Webhook URL (`https://discord.com/api/webhooks/...`) | Optional | Yes |

## 2. Verified Integrations (Observed Evidence)
- **Cloudflare Workers & D1 (`wrangler` 4.177.0)**:
  - `npx wrangler d1 migrations apply wakebase-dev --local` applied `0001_initial.sql` (5 statements) and `0002_full_backend.sql` (17 statements).
  - `npx wrangler dev --local --port 8787 --test-scheduled` served `/v1/health` (200), `/v1/auth/register` (201), `/v1/auth/login` (200), `/v1/pairing/invites` (201), `/v1/pair` (201), `/v1/activity` (204), `/v1/decision` (200 `skip` `active_app`), `/v1/status` (200), `/v1/stats` (200), `/cdn-cgi/handler/scheduled` (200), and `DELETE /v1/projects/:id` (204).
- **Realistic Next.js App (`fixtures/realistic-app`)**:
  - Contains `@supabase/supabase-js` + `wrapSupabaseClient`, CRUD route (`app/api/items`), auth route (`app/api/auth/session`), `middleware.js`, and existing `vercel.json` cron (`/api/existing-digest`).
  - Installed `wakebase-local-preview` via `npm pack` tarball, ran `npx wakebase audit`, `npx wakebase init --apply`, `npm run build` (`next build`), and `npx wakebase remove --apply` cleanly.
- **Scale Benchmarks (`tests/benchmark.ts`)**:
  - Verified 100, 1,000, and 10,000 projects: constant **2 SQL queries** for dashboard, **2 SQL queries** for heartbeat decision, **1 pending / 19 duplicate** on 20 concurrent claims, and **66.9 MB RSS** at 10,000 projects.

## 3. Remaining External Blockers & Required User Actions
1. **Cloudflare Production Auth**: Run `npx wrangler login`, create production D1 (`npx wrangler d1 create wakebase-prod`), update `database_id` in `wrangler.toml`, apply remote migrations (`npx wrangler d1 migrations apply wakebase-prod --env production --remote`), set `SIGNING_SECRET` & `MASTER_KEY_HEX` via `wrangler secret put --env production`, and deploy (`npx wrangler deploy --env production`).
2. **Supabase Staging Sentinel**: Run `db/sentinel.sql` once in your Supabase SQL Editor.
3. **Vercel Production Cron**: Deploy your Next.js app with server-only env vars and verify `09:00 UTC` execution in Vercel production logs.
4. **Symlink Test**: Run `npm test` on Linux/macOS CI or elevated Windows to verify the symlink refusal test without `EPERM`.
