# WakeBase · 48-hour preview kit

Start with docs/SPRINT.md and ANTIGRAVITY.md. This private starter includes a runnable scheduled CLI, a proposed activity-aware database design and local tests. No npm release, cloud service or live deployment is included.

## Local baseline

Use Node 24 and Python 3.12 with SQLite 3.37 or later. No external packages are needed for the starter tests. Run npm test from this folder. On Windows where python3 is unavailable run these separately.

```sh
node --test tests/core.test.mjs
py -3 tests/schema.py
```

## Personal staging project

Use a disposable Next.js App Router project with Next.js and @supabase/supabase-js declared in package.json. Use a clean checkout. Run commands from its root, replacing the example CLI path with your extracted location.

```sh
node "/path/to/WakeBase/src/cli.mjs" init
node "/path/to/WakeBase/src/cli.mjs" init --apply
node "/path/to/WakeBase/src/cli.mjs" doctor
```

Preview currently lists paths only. Inspect git status and the generated files before committing. Keep .wakebase-install.json for ownership checks. Avoid sharing it with untrusted writers.

Review db/sentinel.sql in a disposable Supabase project before applying it once. It creates a dedicated table exposing only a constant ID to anonymous readers. Do not reuse a business table. Configure WAKEBASE_URL as the standard project HTTPS origin without trailing slash, WAKEBASE_PUBLISHABLE_KEY as the project's publishable key and CRON_SECRET as a securely generated random secret. Set these in server-only deployment settings. Local CLI commands use exported process variables and never load .env automatically.

Run the CLI with test to check the database directly. Build and inspect the app, then deploy normally when authorized. Check Vercel production logs for the daily 09:00 UTC schedule. Review middleware, redirects and deployment protection. Local status cannot prove a live schedule. The active scheduled mode checks daily regardless of traffic.

To uninstall run remove first, then remove --apply after review. Redeploy. Remove test-only settings after checking dependencies. The CLI never deletes database objects. Retire the dedicated sentinel separately only after verifying ownership. Never delete a shared CRON_SECRET.

For architecture and acceptance criteria see docs. Files in db other than sentinel.sql are for SQLite and D1 experiments only. No Redis, proprietary service credentials or production data are required for local tests.
