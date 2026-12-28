# WakeBase Deployment Guide

## 1. Local / Scheduled Mode (No Cloud Account Required)
1. Apply `db/sentinel.sql` once in a disposable Supabase project to create `public.wakebase_probe` with read-only `anon` RLS for `id = 1`.
2. In your Next.js App Router project:
   ```sh
   node /path/to/wakebase/src/cli.mjs init
   node /path/to/wakebase/src/cli.mjs init --apply
   node /path/to/wakebase/src/cli.mjs doctor
   ```
3. Set server-only environment variables in Vercel:
   - `WAKEBASE_URL=https://<project-ref>.supabase.co`
   - `WAKEBASE_PUBLISHABLE_KEY=sb_publishable_...`
   - `CRON_SECRET=<32+ random bytes>`
4. Deploy to production (`vercel --prod` or git push) and verify the `09:00 UTC` cron in Vercel production logs.

## 2. WakeBase Cloud (Cloudflare Workers + D1)
1. Create a D1 database (`wrangler d1 create wakebase`) and apply `db/migrations/0001_initial.sql` and `db/migrations/0002_full_backend.sql`.
2. Configure Worker secrets (`wrangler secret put SIGNING_SECRET`, `wrangler secret put MASTER_KEY_HEX`, optional `RESEND_API_KEY`).
3. Deploy `src/cloud/worker.ts` and pair projects using `wakebase connect --invite <wb_pair_...>`.
