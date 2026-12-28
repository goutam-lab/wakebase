# WakeBase | High-level design

**Draft 0.1 · 27 December 2026 · Engineering review**  
Companion to the WakeBase PRD. All commands and interfaces are proposals.

## 1. System decision

A TypeScript CLI installs a protected Next.js App Router endpoint. Vercel invokes it daily in production, including when the website has no visitors. The endpoint can run in two modes.

| Mode | How it decides | What the developer connects |
|---|---|---|
| Scheduled | Run one read-only database check per daily invocation | Existing Vercel and Supabase project |
| Activity-aware beta | Check only after five days without an observed successful app query or successful probe | Same project plus one-time pairing with WakeBase Cloud and instrumentation of the app's server-side client |

The second mode implements the original idle-only idea. It needs durable state outside Supabase. Reading Supabase each day to decide whether to contact Supabase would itself generate traffic. Cloud pairing removes the need for a separate Redis account. Scheduled mode stays independent of WakeBase Cloud.

## 2. Deployment boundaries

```mermaid
flowchart TD
    CLI["Local CLI"] -->|Reviewed changes| Repo["Developer repository"]
    Repo -->|Production deploy| Route["Next.js check route"]
    Cron["Vercel Cron"] -->|Daily authenticated GET| Route
    App["Server-side app client"] -->|Normal requests| DB["Supabase database"]
    App -->|Optional activity signal| Worker["WakeBase Worker"]
    Route -->|Optional decision and result| Worker
    Worker --> State["Cloudflare D1"]
    Route -->|Read when due| DB
```

The diagram shows both modes. Only activity-aware installations use the Worker and D1. The developer owns the database connection and deployment. The Worker never receives database credentials or issues requests to a user-supplied URL.

| Component | Responsibility | Failure boundary |
|---|---|---|
| CLI | Detect project layout, preview changes, maintain an ownership manifest and diagnose conflicts | Installation stops before mutation on ambiguity |
| App integration | Report successes from explicitly wrapped server-side database operations | Reporting errors must not fail an application request |
| Cron route | Authenticate the scheduler, make a decision, execute the probe and report outcome | No cached result or redirect counts as a completed check |
| Probe adapter | Use a configured read of a dedicated, non-sensitive test record | Return a bounded result code, never a row or raw provider response |
| Worker and D1 | Pair projects, track timestamps, grant a short lease and accept results | An unavailable decision service produces unknown status |

## 3. Installation and rollback

1. Find the package root, App Router directory, Supabase dependency and existing schedules. Inspect environment variable names only. Ask for an explicit project path in ambiguous workspaces.
2. Preview the route, schedule entry, optional client wrapper and manifest. Require a developer-selected read-only probe that returns a known sentinel. Supply setup guidance if none exists. Never infer a business table or apply database changes silently.
3. Validate the plan against existing files. Preserve unrelated routes and schedules. On local write failure, restore the original files. A second identical initialization produces an empty diff.
4. Configure the scheduler secret in the hosting environment. For activity-aware mode, pair once and store the project token in server-only settings. Deploy to production. A preview deployment cannot demonstrate scheduled execution.
5. Verify a manual probe and then a real scheduled invocation separately. Removal reverses owned edits only, flags modified files for review and offers cloud disconnection. Redeploy to retire the live route and schedule.

## 4. Decision logic

Use UTC server time. The default inactivity interval is 120 hours, evaluated once daily. Five days is a product hypothesis. Supabase does not publish a guaranteed safe heartbeat interval.

```mermaid
flowchart TD
    Start["Authenticated daily run"] --> Mode{"Activity-aware?"}
    Mode -->|No| Probe["Read sentinel"]
    Mode -->|Yes| State{"State available?"}
    State -->|No| Unknown["Record unknown and skip"]
    State -->|Yes| Due{"Due and lease acquired?"}
    Due -->|No| Skip["Skip and record reason"]
    Due -->|Yes| Probe
    Probe --> Match{"Expected result?"}
    Match -->|Yes| Success["Record probe success"]
    Match -->|No| Fail["Record failure"]
```

- On pairing, require an initial successful test and use its timestamp as the starting probe baseline. A test does not prove the scheduler works.
- Set the next due time to the later of last observed app success and last probe success, plus the inactivity interval. Skip while current time is earlier. A skipped run never advances either timestamp.
- Atomically recheck eligibility and acquire a 60-second project lease. Use the project and UTC schedule date to deduplicate a completed daily run. An expired lease permits recovery. A crash after the read can cause a repeated read, so the probe must be side-effect free.
- Give each read three seconds. Retry one timeout or transient server error once with short jitter within an eight-second total budget. Do not retry permission errors, unexpected results or rate limits immediately. Record the failure and leave the last success untouched.
- Scheduled mode has no shared ledger. Duplicate invocations may repeat a harmless read. Use provider logs for execution history in this mode.
- If the activity service is unreachable, skip the conditional probe and expose the failure in deployment logs. Never switch modes silently. A lost app signal can cause an unnecessary check. A lost probe result leaves success unconfirmed.

**Worked example** — A successful app read on Monday at 15:00 UTC makes the next probe eligible on Saturday at 15:00. A daily 09:00 UTC run skips Saturday and probes Sunday. A new Saturday evening app read moves eligibility forward again. A missed run can extend this delay.

## 5. Trust and data

| Record | Minimum fields | Proposed retention |
|---|---|---|
| Project | Random ID, token verifier, interval, enrollment time, enabled flag | Until disconnection |
| Activity | Last observed app success, last probe success, last scheduled contact | Latest values only |
| Run | Project ID, daily key, lease expiry, outcome, duration and coarse error category | 14 days |

Use a per-project token for cloud writes, enforce project isolation and reject revoked tokens. Validate scheduler authorization before any database operation. Keep pairing and scheduler credentials out of browser bundles, logs and source control. Do not require a Supabase service-role key. Grant the probe only the access it needs.

Suppress repeated activity signals within a short interval per warm instance. Use server-observed receipt times and rate limits. Cold starts can create extra signals. Browser-only queries, other services and unwrapped clients remain invisible. Describe this as **observed activity** throughout the UI. Never upload SQL, request bodies, user IDs, query results or environment values.

## 6. Capacity and verification

Target a zero-additional-cost pilot. At 20 projects, 20 activity reports per project per day and two scheduler calls to the Worker per project, expect about 440 Worker requests per day before retries, dashboard traffic or pairing. Measure real writes including indexes, execution time and bursts before increasing enrollment. The estimate assumes low traffic and is not a capacity guarantee.

| Risk | Verification before release |
|---|---|
| Setup corrupts a repo | Compare before/after fixtures for both app layouts, duplicate installs, conflicts and edited generated files |
| Job appears healthy without executing | Test redirect, cache, invalid authorization and missing scheduled receipt separately |
| Incorrect inactivity calculation | Simulate the exact boundary, delayed schedules, repeated calls and failed results with a controlled clock |
| Signal collector fails | Force a Worker outage and confirm app success, unknown monitor status and no conditional read |
| Provider pauses despite probes | Observe a consenting test project over at least 14 days. Record warnings and pauses separately from successful probes |

## 7. Decisions still open

Validate whether one-time pairing is acceptable, how many beta apps use only browser clients, and whether a longer or shorter interval is useful. Consider an independent missing-run alert after the pilot. A scheduler cannot reliably report its own complete outage.

## Platform references

- [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing) covers the weekly activity assessment.
- [Vercel cron setup](https://vercel.com/docs/cron-jobs/quickstart), [limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) and [runtime behavior](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) inform the production schedule and diagnostics.
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) inform the pilot budget.
