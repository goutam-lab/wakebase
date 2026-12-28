# Required User Actions (External Accounts, Credentials & Deployment)

No live databases, cloud accounts, or paid services were modified or deployed. Before going live, complete these steps:

1. **Supabase (Free Tier) — Staging Sentinel**
   - Review and run `db/sentinel.sql` once in your Supabase SQL Editor.
   - Verify `anon` can only `SELECT id` from `public.wakebase_probe` where `id = 1`.

2. **Vercel (Hobby / Pro) — Next.js Deployment**
   - Set these **server-only** environment variables in Vercel Project Settings:
     - `WAKEBASE_URL` = `https://<project-ref>.supabase.co` (no trailing slash)
     - `WAKEBASE_PUBLISHABLE_KEY` = `sb_publishable_...`
     - `CRON_SECRET` = `<32+ byte random hex/base64>`
     - *(Optional for Activity-Aware mode)* `WAKEBASE_CLOUD_URL` = `https://<your-worker-domain>` and `WAKEBASE_PROJECT_TOKEN` = `<wb_tok_...>`
   - Deploy and confirm the daily `09:00 UTC` invocation in Vercel Production Logs.

3. **Cloudflare Workers + D1 (Free Tier) — Activity-Aware Control Plane**
   - Install/authenticate Wrangler (`npx wrangler login`).
   - Create D1 database and update `database_id` in `wrangler.toml`:
     ```sh
     npx wrangler d1 create wakebase
     npx wrangler d1 migrations apply wakebase --remote
     ```
   - Set Worker secrets:
     ```sh
     npx wrangler secret put SIGNING_SECRET
     npx wrangler secret put MASTER_KEY_HEX
     ```
   - Deploy Worker:
     ```sh
     npx wrangler deploy
     ```

4. **Notification Credentials (Optional)**
   - For live email alerts: `npx wrangler secret put RESEND_API_KEY` (and configure sender address).
   - For Discord alerts: supply an `https://discord.com/api/webhooks/...` URL via `PUT /v1/projects/:id/notifications`.

5. **Linux/macOS or Elevated Windows Symlink Check**
   - Run `npm test` on Linux/macOS CI (or elevated Windows) to execute the symlink refusal test without `EPERM` skip.
