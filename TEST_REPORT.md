# WakeBase Test & Verification Report

## Automated Checks (Observed)
- `npx tsc --noEmit`: **Passed** (0 errors, strict TypeScript).
- `npx eslint src tests`: **Passed** (0 errors).
- `node --test tests/core.test.mjs tests/backend.test.ts`: **24 passed, 0 failed, 1 skipped** (`symlinked config or route is refused` skipped on non-elevated Windows host due to `EPERM`).
- `py -3 tests/schema.py`: **Passed** (SQLite lease fencing, activity, isolation, index, cascade, and 2-SELECT constant query count at 1, 10, and 50 projects).
- `fixtures/nextjs-app` (`init --apply` -> `next build` -> `remove --apply`): **Passed** (Next.js 15.5.31 compiled `ƒ /api/wakebase` cleanly).
- `npm audit --audit-level=high`: **Passed** (0 vulnerabilities).
- `npm pack --dry-run`: **Passed** (59 files, 67.6 kB).

## Unverified External Checks
- Live Vercel `09:00 UTC` cron delivery, live Supabase RLS grants, and live Cloudflare Worker/D1 deployment remain unverified until deployed with user-supplied credentials.
