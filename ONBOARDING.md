# WakeBase Onboarding Guide (`0.1.0-beta.1`)

## 1. Install
```sh
npm install wakebase
npx wakebase audit
npx wakebase init
npx wakebase init --apply
```

## 2. Configure Supabase Sentinel (Once)
Run `node_modules/wakebase/db/sentinel.sql` in your Supabase SQL Editor to create `public.wakebase_probe` with read-only `anon` RLS for `id = 1`.

## 3. Set Server-Only Environment Variables (Vercel)
- `WAKEBASE_URL` = `https://<project-ref>.supabase.co` (no trailing slash)
- `WAKEBASE_PUBLISHABLE_KEY` = `sb_publishable_...`
- `CRON_SECRET` = `<32+ random characters>`
- *(Optional, Activity-Aware Mode)*:
  - `WAKEBASE_CLOUD_URL` = `https://<your-worker>.workers.dev`
  - `WAKEBASE_PROJECT_TOKEN` = `<wb_tok_...>` (issued once by `npx wakebase connect --invite <wb_pair_...>`)

## 4. Optional Activity-Aware Client Wrapper
Wrap your server-side Supabase client without altering query responses:
```js
import { wrapSupabaseClient } from 'wakebase/client'
export const supabase = wrapSupabaseClient(rawClient, {
  cloudUrl: process.env.WAKEBASE_CLOUD_URL,
  projectToken: process.env.WAKEBASE_PROJECT_TOKEN
})
```

## 5. Verify & Uninstall
```sh
npx wakebase doctor
npx wakebase test
npx wakebase remove --apply
```
