# WakeBase · Low-level design

**Engineering draft 0.2 / 27 December 2026 / 48-hour preview**

Read alongside the original HLD and PRD. This revision specifies the two-day release boundary. Code in the archive implements the local scheduled path in JavaScript ES modules. The cloud contracts below are implementation targets. Do not call the preview production-ready.

## 1. Components and contracts

| Component | Input → output | Invariant |
|---|---|---|
| CLI entry | command, cwd, apply flag → exit code and safe text | Operate on one trusted project root. No install scripts or remote writes |
| Discovery | package.json, app paths, vercel.json → local plan | Exactly one app root. Refuse conflicts and symbolic links |
| Manifest | generated route SHA-256, original key presence → change detection | No original file contents or secrets. Hash detects accidental edits only |
| Route | GET with bearer credential → no-store JSON | Require authentication before any read. Node runtime only |
| Probe | explicitly configured Supabase host and publishable key → outcome enum | Fixed path and expected integer. No cookies, user session, arbitrary URL or returned rows |
| Cloud client, planned | project-scoped token and status metadata → bounded decision | Never transfer deployment credentials to the Worker |
| D1 repository, planned | authenticated project scope and prepared statements → record | One current snapshot per project and one row per UTC schedule day |

The preview supports standard hosted Supabase URLs, the modern publishable key and the default Next.js route convention. Reject unsupported rewrites, base paths, custom extensions and static exports during production readiness checks. The current doctor only verifies local installation and variable presence. Runtime redirect, cache and schedule verification remain manual.

## 2. Scheduled execution

1. Vercel sends GET /api/wakebase on the production deployment daily at 09:00 UTC within the provider's scheduling window.
2. Verify the complete Authorization header against the server secret using equal-length buffers and timingSafeEqual. Missing or short configuration fails closed. Respond 401 with no network read.
3. Send an uncached HTTPS GET to the configured project's PostgREST endpoint with only the publishable key. Request the sentinel ID with a limit of one. Do not follow redirects.
4. Accept HTTP 200 and exactly one matching numeric ID. Return 200 with result ok. Empty data or a redirect is unexpected. Return 503 on failed probes. Distinguish denied, configuration, rate_limited, timeout, network and upstream.
5. Two attempts maximum for network failure, timeout or 5xx. Each has a three-second abort signal and one jittered delay of 100–250 ms between attempts. Verify actual timing under load before enforcing the HLD eight-second wall-clock budget. Each invocation is independent. Duplicate scheduled invocations may repeat a harmless read.

A manual CLI test bypasses the route and checks the database only. Production logs must prove scheduled delivery. A green homepage cannot do this.

## 3. Activity-aware extension · planned

Only a successful wrapped server-side app call counts. Record a signal after success with a bounded platform-supported background task. Suppress signals per warm instance for five minutes, tolerate duplicates across instances and bound server-side rates. A dropped signal can cause an extra read. A reporting failure must never change a successful application response.

| Worker endpoint | Request | Success and effect |
|---|---|---|
| POST /v1/pair | Single-use invite, verified initial probe receipt | 201, show project token once. Bootstrap issuance and receipt verification still need implementation |
| POST /v1/activity | Empty body | 204, advance last_app using server time |
| POST /v1/decision | Empty body | 200, return skip, duplicate or a pending lease with its UTC day |
| POST /v1/result | day, lease_id, result, duration_ms | 204 on accepted result, 409 on stale or duplicate lease |
| GET /v1/status | No parameters | 200, current snapshot and up to 14 days of outcomes |
| DELETE /v1/project | Separate owner authorization and explicit confirmation | 204, revoke access and cascade deletion |

All endpoints except pairing derive scope from the verified credential. A project runtime token must not authorize account deletion or pairing. Owner authentication, one-use invites and revocation after backup restoration are missing from the starter schema. Keep public pairing disabled until these are implemented. Reject extra fields, bodies over 1 KiB and wrong media types. Use 400 for bad input, 401 for failed authentication, 403 for insufficient privilege, 429 for throttling and 503 for unavailable state. Never log credentials or request bodies.

## 4. Database implementation notes

- Apply db/001.sql only to an empty D1 test database. D1 stores metadata. The separate Postgres sentinel belongs to the developer. Never execute one engine's SQL on the other.
- Use UTC integer seconds throughout. Generate IDs and leases from a cryptographically secure random source. Scope from the token lookup. For enrollment set last_probe from the initial test. Store only the token verifier.
- Decision batch updates last_contact and executes db/claim.sql with project ID, server epoch seconds and fresh lease ID. Use D1 prepared batch operations. No raw transaction control. No outbound HTTP inside a transaction.
- An empty claim result means no work. A skipped result consumes the day. A pending lease authorizes one probe. An expired pending row may be reclaimed on another invocation. Runs cannot retry themselves. The next daily invocation remains the fallback.
- Complete via db/finish.sql with project ID, original day, lease ID, outcome, elapsed milliseconds and server time. Only a valid pending lease can advance the success timestamp through the trigger. Use duration from lease acquisition. A stale result cannot replace a newer result.
- Store last_app using a monotonic update. In a race the claim observes the most recent committed signal at decision time. A later signal cannot cancel an in-flight probe.
- Delete expired runs daily in indexed batches of 200 using the started timestamp and a strict 14-day cutoff. Apply the same cutoff on reads even if cleanup lags. Historical backups may outlive live deletion. Document the provider recovery window before onboarding.

## 5. Database performance and Redis policy

| Operation | SQL budget including token lookup | Access path |
|---|---|---|
| Status | 2 statements | Unique token digest lookup returns snapshot, then indexed range on project and day, limit 14 |
| Activity | 2 | Unique verifier then primary-key update |
| Decision | 3 | Verifier, contact update, conditional upsert |
| Result | 2 plus bounded trigger | Verifier and composite key update |
| Future project list | At most 2 per page | Add owner-scoped keyset index before launch. Select snapshots directly |

Do not fetch histories in a project loop. If a page needs outcomes, issue one bound batch for only its authorized IDs and a bounded day range. Group results in memory. Avoid SELECT star, offset pagination on growing lists and indexes duplicating a primary key. CI must compare statement counts at 1, 10 and 50 projects and inspect query plans. The suite verifies single-project index use and two SELECTs for preauthorized fixture pages. Live authorization and D1 performance remain untested.

**Redis is deferred.** The decision must remain correct on a cold start, cache miss or eviction. D1 conditional writes own the lease. For a future high-read dashboard, measure latency and rows read first. If indexed reads miss the agreed latency budget, cache only derived status snapshots for up to 30 seconds using tenant and project keys. Authorize before lookup, invalidate on write and deletion, and fall back to bounded SQL. Never cache tokens or use cached state to grant a lease. For distributed throttling prefer a platform limiter. Consider Redis atomic counters with expiry only if cross-instance enforcement requires them.

## 6. Verification matrix

| PRD IDs | Evidence required |
|---|---|
| WB-01, 02, 07 | Both layouts, repeat install and edit conflict in tests. Add malformed config, symlink and interrupted-write fixtures |
| WB-03, 05 | Real deployment receipt, redirects and cache checks. Still open |
| WB-04, 06 | Mocked responses and auth tests with a mocked transport. Add RLS staging and log review |
| WB-08, 09, 10, 11, 12 | SQLite verifies claim mechanics only. Worker integration, app instrumentation and end-to-end deletion remain open |

## 7. Engineering references

[Cloudflare D1 security](https://developers.cloudflare.com/d1/reference/data-security/) · [D1 SQL](https://developers.cloudflare.com/d1/sql-api/sql-statements/) · [Supabase key types](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) · [OWASP storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet) · [Vercel cron behavior](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs)
