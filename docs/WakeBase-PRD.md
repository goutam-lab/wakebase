# WakeBase | Product requirements

**Draft 0.1 · 27 December 2026 · Proposed owner Goutam Kumar**  
Scope covers the open-source CLI and an optional activity-aware pilot. WakeBase is a working name. Commands below describe intended behavior.

## 1. User problem

A student deploys a portfolio project, shares the URL with recruiters and spends the next few weeks preparing for interviews. The homepage still opens, but its database-backed demo may fail. The student wants the project checked automatically without running a weekly command, leaving a laptop on or reviewing several dashboards.

**Product promise** — Set up once, deploy, and see when the database check last succeeded. In activity-aware mode, skip the scheduled database read while the app has recently reported successful queries.

A successful check only confirms that a specific read worked at a specific time. It cannot guarantee future availability, prove every feature works or prevent every [Supabase inactivity pause](https://supabase.com/docs/guides/platform/free-project-pausing).

## 2. Who the beta serves

- **Primary users** are students and independent developers running low-traffic personal projects on Next.js App Router, Vercel and Supabase.
- **Secondary users** are maintainers who need to diagnose a schedule that appears configured but never reaches its handler.
- **Out of scope** are production uptime guarantees, automatic restoration of paused databases, automatic billing upgrades, support for every host, and unrestricted project scanning.

## 3. First-use experience

1. Run `npx wakebase init` in a supported project. Review the detected project, proposed edits and two operating modes.
2. Select a safe database test record. Configure the deployment secret once. For activity-aware mode, connect a project and approve instrumentation of the supported server-side client.
3. Review the diff, commit and deploy normally. Setup distinguishes local configuration, a successful manual test and the first confirmed scheduled run.
4. Leave the laptop off. No recurring developer command is required. Run diagnostics on demand when preparing for a demo.

| Choice | Scheduled mode | Activity-aware beta |
|---|---|---|
| Best fit | Simplest setup | Avoid redundant database checks |
| Regular behavior | One scheduled read each day | Daily decision, read only when eligible |
| Extra account or pairing | No WakeBase account | One-time project pairing |
| Evidence | Hosting logs and manual diagnostics | Recent run history and observed activity timestamps |
| Main limitation | Reads even during active periods | Visibility limited to integrated server-side queries |

The installer must explain both modes before selection. Never enable cloud reporting without opt-in.

## 4. Requirements and acceptance tests

**P0** is required for the local CLI release. **P1** is required before advertising activity-aware monitoring. The original idle-only promise is complete only after P1 passes.

| ID | Priority | Requirement | Acceptance test |
|---|---|---|---|
| WB-01 | P0 | Detect supported projects | Recognize both app directory layouts. On an ambiguous root, request a path and make no edits |
| WB-02 | P0 | Preview reversible changes | Declining leaves files unchanged. A repeated install adds no duplicate routes or schedules |
| WB-03 | P0 | Run independently of visitors | On a production test deployment, verify a scheduled invocation with no browser or local process running |
| WB-04 | P0 | Confirm an actual database read | Only the expected sentinel passes. Empty data, unauthorized access and a timeout each produce distinct results |
| WB-05 | P0 | Diagnose common cron failures | Detect a missing handler, redirect, missing secret setting and incompatible schedule. Label unverified runtime behavior unknown |
| WB-06 | P0 | Protect user code and data | No secret values appear in CLI output or tracked files. Unauthenticated requests cause zero probe reads |
| WB-07 | P0 | Remove safely | Restore unchanged generated edits, retain unrelated configuration and flag user-modified files. Remind the user to redeploy |
| WB-08 | P1 | Observe successful application activity | A wrapped query success updates activity. Failed queries and automated probes never count as user activity |
| WB-09 | P1 | Skip unnecessary reads | At 119 hours after last success, skip. At 120 hours, permit one eligible check. A newer app success postpones it |
| WB-10 | P1 | Handle missing evidence | When the decision service fails, report unknown and skip the conditional read. Normal app requests continue |
| WB-11 | P1 | Explain run history | Display last app success, last probe success and last scheduled contact separately. A skipped run never appears as a passed probe |
| WB-12 | P1 | Disconnect cleanly | Revoke the project token and remove active project data on confirmed disconnection. Reject subsequent writes |

## 5. CLI behavior

| Proposed command | User-visible result |
|---|---|
| `npx wakebase init` | Show mode choices, prerequisites, proposed changes and deployment steps |
| `npx wakebase doctor` | Run read-only configuration checks and suggest a specific fix for each finding |
| `npx wakebase test` | Explicitly run a single read-only probe and report the observed result |
| `npx wakebase status` | Show configuration and available execution evidence. Point to deployment logs when history is unavailable |
| `npx wakebase remove` | Preview removal and offer disconnection if the project was paired |

**Example status after an active day**

| Evidence | Example output |
|---|---|
| Scheduled contact | 27 Dec, 09:00 UTC |
| Decision | Skipped because the app reported a successful query 2 hours ago |
| Last confirmed probe | 23 Dec, 09:00 UTC |
| Earliest next eligibility | 1 Jan, 07:00 UTC, unless later activity is observed |

If there is no confirmed scheduled contact, show **Awaiting first scheduled run**. In paired mode, flag a gap longer than 36 hours as **Schedule overdue** when the user views status. Never infer a database outage from an overdue schedule alone.

## 6. Pilot and success criteria

Recruit 20 consenting personal projects through student developer communities. Start with disposable test deployments. Include both operating modes and observe for at least 14 days. These are proposed targets, not measured results.

| Measure | Pilot target | How to measure |
|---|---|---|
| Setup completion | At least 16 of 20 | Count users who deploy and pass a manual probe without maintainer intervention |
| Time to configure | Median under 10 minutes | Measure from CLI start to ready-to-deploy, excluding hosting build time |
| Unattended activation | At least 90% of configured deployments | Check for a confirmed scheduled invocation within 36 hours of deployment |
| Idle-only correctness | All deterministic boundary tests pass | Use a controlled clock and count database reads in active, idle and failure cases |
| Safety | Zero unexpected file overwrites or credential disclosures | Review fixture diffs, captured logs and pilot reports |
| Cost | ₹0 additional pilot spend | Review actual requests, storage and provider usage before expanding |

Record pause warnings, actual pauses and missed runs separately. A small pilot cannot establish a universal pause-prevention guarantee. Collect local-mode results through voluntary reports. Do not add default usage telemetry.

## 7. Release sequence and trade-offs

1. **Local CLI preview** delivers P0, a sample Next.js project and reproducible installation and removal tests. Label this release scheduled monitoring.
2. **Activity-aware pilot** adds P1, one-time pairing, a configurable interval with a five-day default and a 14-day history. Validate signal coverage before inviting more users.
3. **After validation** prioritize independent missed-run alerts, then Demo Mode and portfolio audits. Defer public badges, a full dashboard, additional providers and paid plans until interviews identify demand.

The beta assumes personal projects eligible for [Vercel Hobby](https://vercel.com/pricing) and its [daily scheduling limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing). Free operation depends on actual quotas. Do not silently activate paid resources.

## 8. Decisions to review before implementation

- Will students accept one-time cloud pairing to avoid redundant reads? Track where users abandon setup.
- How many candidate projects query Supabase only from the browser? Offer scheduled mode to those users until a trustworthy activity signal exists.
- Is a dedicated test record too much setup? Compare the guided setup with an existing developer-approved read before expanding the installer.
