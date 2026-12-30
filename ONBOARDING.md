# Install and verify WakeBase

[Home](README.md) · [Activity tracking](docs/wakebase/activity.md) · [CLI reference](docs/wakebase/cli.md) · [Troubleshooting](docs/wakebase/troubleshooting.md) · [Privacy](docs/wakebase/privacy.md)

**Beta 0.1.0-beta.1** · Start with scheduled checks. You can add activity tracking later without changing the sentinel.

## 1. Inspect the project

Use Node 22.18 or newer. At the app root, confirm that `package.json` declares Next.js and `@supabase/supabase-js`. Keep exactly one of `app/` or `src/app/`. Use a clean branch with no existing WakeBase route.

```sh
npm install --save-exact wakebase@0.1.0-beta.1
npx wakebase audit
npx wakebase init
npx wakebase init --apply
npx wakebase doctor
```

The first `init` previews redacted changes. The second writes a Node.js route under `api/wakebase/route.js` inside the app directory, a daily entry in `vercel.json` and `.wakebase-install.json`. Keep the manifest for removal. Check new files with `git status` as well as reviewing the diff.

![Redacted init preview and apply output in a synthetic Next.js fixture](docs/wakebase/assets/install-preview.png)

![Actual doctor output in a local fixture before environment setup](docs/wakebase/assets/terminal.png)

The example shows a valid local installation **before** variables are set. Production execution still needs separate evidence.

## 2. Create the test row

Open a disposable Supabase project's SQL Editor. Review and run [the bundled SQL](db/sentinel.sql) once. Installed copy available in `node_modules/wakebase/db/sentinel.sql`. Stop if the table already exists and verify ownership before proceeding.

The script creates `public.wakebase_probe` with a single integer. It enables row-level security and lets the anonymous role read column `id` for the row with ID 1. It contains no customer data.

## 3. Configure both environments

Set these in your local shell for CLI checks and in the Vercel project's **Production** environment for the deployed route. The CLI reads process variables directly. A Next.js `.env.local` file alone does not populate a separate terminal.

| Variable | Value |
|---|---|
| `WAKEBASE_URL` | `https://<project-ref>.supabase.co` without a trailing slash |
| `WAKEBASE_PUBLISHABLE_KEY` | The matching `sb_publishable_…` key. No service-role key needed. |
| `CRON_SECRET` | A securely generated secret of at least 32 characters. Check existing cron users before rotating. |

Leave demo mode and both cloud variables unset for the first test. Use the provider's secret settings. Never commit environment files.

## 4. Test and deploy

Run `npx wakebase doctor` again, then `npx wakebase test`. Expect `ok`. Fix other results with the [troubleshooting guide](docs/wakebase/troubleshooting.md). Run your production build and deploy the reviewed files.

Vercel [runs cron jobs on production deployments](https://vercel.com/docs/schedules/cron-jobs/quickstart). Check the schedule and follow **Schedules → Cron Jobs → View Logs** for `/api/wakebase`. Look for a scheduled request in the 09:00 UTC hour. A local test cannot confirm delivery.

## 5. Choose the next step

[Enable activity-aware checks](docs/wakebase/activity.md) if you have an invite and server-side queries. Otherwise the deployed route can run scheduled checks without WakeBase Cloud.

## Remove the integration

Remove the optional client wrapper and its import. Preview `npx wakebase remove`, review the diff, then run `npx wakebase remove --apply`. Run `npm uninstall wakebase` and redeploy. Confirm the schedule disappeared. Retire only settings and test tables you own. Cloud deletion is a separate, destructive [owner command](docs/wakebase/cli.md).
