# WakeBase Final Live Validation Report

**Date:** 2026-12-28  
**Live Endpoints:**
- **WakeBase Cloud Worker:** `https://wakebase-cloud-prod.goutam54401.workers.dev`
- **Cloudflare D1:** `wakebase-prod` (`1d8fc98a-b846-49c7-b44c-39fd47211282`, APAC)
- **Vercel Staging App:** `https://wakebase-staging.vercel.app`
- **Supabase Sentinel:** `https://epbhextgsmztuumiymar.supabase.co` (`public.wakebase_probe`)

---

## 1. Live Cloud Pairing & Activity-Aware Mode Verification

- **Initial Finding:** `wakebase-staging` initially had only `WAKEBASE_URL`, `WAKEBASE_PUBLISHABLE_KEY`, and `CRON_SECRET` (running in basic scheduled mode).
- **Remediation:**
  - Paired `wakebase-staging` via `POST /v1/pair` → `project_id = prj_a97f39cc5dc8cfaa341204c5`, `interval_s = 432000`.
  - Configured `WAKEBASE_CLOUD_URL` and `WAKEBASE_PROJECT_TOKEN` as Vercel Production Secrets and redeployed (`dpl_9syjYu4PPnK2kaMg7y2K3qLpz5fV` → `HARigegfPt1vgTJMxYAGA6LcWnM3`).

### Redacted Live Cloudflare D1 State Transitions (`wakebase-prod`)

| Stage | Action Executed | `last_app` | `last_probe` | `last_contact` | `runs` Row |
|---|---|---|---|---|---|
| 1. Paired | `POST /v1/pair` (`initial_probe_ok: true`) | `null` | `1798471012` | `null` | *(none)* |
| 2. Failed Query | `GET /api/items?fail=1` (missing table) | `null` | `1798471012` | `null` | *(none)* |
| 3. Real App Read | `GET /api/items` (`wakebase_probe` select via `wrapSupabaseClient`) | `1798471135` | `1798471012` | `null` | *(none)* |
| 4. Heartbeat Check | `GET /api/wakebase` (`200 {"result":"skipped","reason":"active_app"}`) | `1798471135` | `1798471012` | `1798471191` | `day=20815, result='skipped', duration_ms=null` |

---

## 2. Intelligent Heartbeat Validation (Controlled-Clock Suite: `tests/validation_suite.test.ts`)

*Note: Accelerated 120-hour inactivity transitions and simulated outages were executed using controlled clocks in `tests/validation_suite.test.ts`.*

| Scenario | Execution | Observed Result |
|---|---|---|
| **TEST A — Active application** | `POST /v1/activity` + `/api/wakebase` | `200 {"result":"skipped","reason":"active_app"}`, `0` probe reads |
| **TEST B — Inactive application (120h)** | Advance `432000s` + `/api/wakebase` | `200 {"result":"ok"}`, `1` probe read |
| **TEST C — Activity resumes** | `POST /v1/activity` + `GET /v1/status` | `next_eligible_at` recalculated to `last_app + 432000` |
| **TEST D — Concurrent heartbeats (10x)** | 10 parallel `/api/wakebase` requests | Exactly `1` probe read executed; `9` deduplicated |
| **TEST E — WakeBase Cloud unavailable** | `wrapSupabaseClient` with failing Cloud `fetch` | App query returned `{ data: [{ id: 99 }], error: null }` unaffected |
| **TEST F — Database unavailable** | Probe receives `503` | `503`, `failure` alert queued, `last_probe` unchanged |
| **TEST G — Successful heartbeat** | Probe receives `200 [{ id: 1 }]` | `last_probe` updated, `last_app` unchanged, `recovery` alert queued |

---

## 3. Automatic Cron Verification Status

- **Vercel Cron (`0 9 * * *`):** Configured in `fixtures/realistic-app/vercel.json`. **Unverified unattended run** — awaiting the first `09:00 UTC` production schedule window in Vercel Production Logs. (Manual authenticated HTTP checks are not counted as scheduled cron proof.)
- **Cloudflare Cron (`0 10 * * *`):** Deployed on `wakebase-cloud-prod` and verified locally via `wrangler dev --test-scheduled` (`200`). **Unverified unattended production trigger** — awaiting the first `10:00 UTC` production trigger.

---

## 4. Developer Experience (Fresh `npm pack` Install)

- **Commands required:** 3 (`npm install <package>`, `npx wakebase init --apply`, `npx wakebase remove --apply`; optional `npx wakebase audit` & `npx wakebase doctor`).
- **Measured install + tarball time:** `24.33s` total (`npm pack` + `npm install` + `audit` + `init --apply` + `remove --apply`).
- **Files added on `init --apply`:** 3 (`app/api/wakebase/route.js`, `vercel.json`, `.wakebase-install.json`).
- **Files remaining after `remove --apply`:** Restored cleanly to original `package.json` + `package-lock.json` (`2` files).
- **Manual steps:** Create `public.wakebase_probe` once (`db/sentinel.sql`) and set server-only env vars (`WAKEBASE_URL`, `WAKEBASE_PUBLISHABLE_KEY`, `CRON_SECRET`, plus `WAKEBASE_CLOUD_URL` & `WAKEBASE_PROJECT_TOKEN` for activity-aware mode).
