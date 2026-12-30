![WakeBase — activity-aware database checks](docs/wakebase/assets/cover.png)

# WakeBase

**Check the database behind your Next.js app, even when nobody visits.** WakeBase adds a protected Vercel Cron route that reads one known value from Supabase. Pair it with WakeBase Cloud to skip that read when your app has already reported a successful query.

[![npm beta](https://img.shields.io/badge/npm-0.1.0--beta.1-147d62)](https://www.npmjs.com/package/wakebase/v/0.1.0-beta.1) ![Node](https://img.shields.io/badge/Node-%E2%89%A522.18-23363b) ![Runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-147d62) [![License](https://img.shields.io/badge/license-MIT-23363b)](LICENSE)

[Install](ONBOARDING.md) · [Activity tracking](docs/wakebase/activity.md) · [Architecture](docs/wakebase/architecture.md) · [Database ER](docs/wakebase/database.md) · [REST API](docs/wakebase/api.md) · [CLI reference](docs/wakebase/cli.md) · [Troubleshooting](docs/wakebase/troubleshooting.md) · [Privacy](docs/wakebase/privacy.md)

---

## Table of Contents

- [The homepage loads. Can the app read data?](#the-homepage-loads-can-the-app-read-data)
- [Before & After WakeBase](#before--after-wakebase)
- [Start with a preview](#start-with-a-preview)
- [Choose what happens each morning](#choose-what-happens-each-morning)
- [A real skip, explained](#a-real-skip-explained)
- [Documentation Index](#documentation-index)
- [Working on WakeBase](#working-on-wakebase)

---

## The homepage loads. Can the app read data?

A recruiter opens your portfolio demo. The static shell loads, but the data panel is empty. A homepage uptime check can miss that failure. WakeBase tests a specific database read and helps you distinguish a failed read from a schedule that never ran.

| Your question | Where to look |
|---|---|
| Does my machine reach the database? | `npx wakebase test` checks the sentinel directly. |
| Did the daily job reach WakeBase Cloud? | `npx wakebase logs` shows recent decisions for a paired project. |
| Why was there no database read? | Compare the last app signal, last probe and next eligible time. |

> **Public beta** · A successful probe confirms access to one test row. It cannot verify login or every query. Supabase assesses [activity across seven days](https://supabase.com/docs/guides/platform/free-project-pausing). No probe interval guarantees that your project will stay active.

## Before & After WakeBase

| Scenario | Without WakeBase | With WakeBase |
|---|---|---|
| **Portfolio demo goes quiet** | Homepage returns HTTP 200 while database queries silently fail. | Daily protected `GET /api/wakebase` verifies an actual `public.wakebase_probe` read (`200 ok` vs `503`). |
| **App is actively used all week** | Naive cron jobs hit Supabase every day regardless of real traffic. | Activity-aware mode wraps server queries (`wrapSupabaseClient`) and **skips** the sentinel read while active. |
| **Cron misconfiguration** | Redirects, missing `CRON_SECRET`, or `output: 'export'` fail silently. | `npx wakebase doctor` and `npx wakebase audit` flag incompatible `next.config.*` and missing settings before deploy. |
| **Removing the integration** | Manual edits scattered across routes and `vercel.json`. | `npx wakebase remove --apply` cleanly reverts owned files using `.wakebase-install.json` SHA-256 checks. |

## Start with a preview

Use Node 22.18+ in a Next.js App Router project with `@supabase/supabase-js` declared. Start on a clean branch.

```sh
npm install --save-exact wakebase@0.1.0-beta.1
npx wakebase audit
npx wakebase init
```

![WakeBase CLI demo on a synthetic Next.js fixture](docs/wakebase/assets/cli-demo.gif)

Review the proposed files. Run `npx wakebase init --apply` to create the route, schedule and ownership manifest. **Before deploying**, follow the [setup guide](ONBOARDING.md) to create the sentinel, set three server variables and test the read.

## Choose what happens each morning

| | Scheduled | Activity-aware |
|---|---|---|
| At the daily trigger | Read the sentinel | Ask the Worker whether a read is due |
| Setup | Route + sentinel + Vercel | Also pair a project and wrap the server client |
| Best fit | Browser-only apps or simple monitoring | Apps that query Supabase on the server |
| Evidence | Vercel logs | Vercel logs plus decision history |

![A daily call asks the Worker whether a read is due. Recent activity skips the read. A failed decision returns unknown.](docs/wakebase/assets/flow.png)

The default schedule is `0 9 * * *` in UTC. The daily trigger runs independently of traffic. Activity-aware mode considers only the successful calls it observes.

## A real skip, explained

The staging app reported a successful query on 28 December 2026. Two later decisions skipped the sentinel. The schedule kept running while the last successful probe timestamp stayed unchanged.

![Reported queries and skips on 28–30 December, followed by the projected five-day threshold and next eligible run](docs/wakebase/assets/timeline.png)

[Read the timing example](docs/wakebase/activity.md) · [Understand a missed run](docs/wakebase/troubleshooting.md)

## Documentation Index

| Guide | Covers |
|---|---|
| [Onboarding Guide](ONBOARDING.md) | Step-by-step install, sentinel SQL, Vercel env vars, and safe removal |
| [Activity-Aware Checks](docs/wakebase/activity.md) | Pairing, `wrapSupabaseClient`, 5-minute suppression, and IST timeline |
| [Architecture & Workflows](docs/wakebase/architecture.md) | System boundaries, heartbeat sequence, and auth/pairing Mermaid diagrams |
| [Database Schema & ER](docs/wakebase/database.md) | Cloudflare D1 / SQLite ER diagram, migrations `0001`–`0003`, and indexes |
| [REST API Reference](docs/wakebase/api.md) | Complete `/v1/*` endpoints, payloads, status codes, and OpenAPI spec |
| [CLI Reference](docs/wakebase/cli.md) | All 13 CLI commands and runtime tuning variables |
| [Troubleshooting](docs/wakebase/troubleshooting.md) | Diagnostics for `configuration`, `denied`, `unexpected`, `unknown`, and cron |
| [Data Boundaries & Safety](docs/wakebase/privacy.md) | What leaves the app, token separation, and data lifecycle |
| [Maintainer Playbook](docs/wakebase/development.md) | Test suites, pre-release checklist, and documentation release steps |

## Working on WakeBase

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Architecture](docs/wakebase/architecture.md) · [Maintainer playbook](docs/wakebase/development.md) · [Report a bug](https://github.com/goutam-lab/wakebase/issues)

When reporting a problem, include the version, runtime and redacted output. Never attach credentials, invite codes or database rows. For sensitive reports, follow [docs/SECURITY.md](docs/SECURITY.md).

MIT · Built by [Goutam Kumar](https://github.com/goutam-lab)
