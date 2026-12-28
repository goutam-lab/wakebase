# WakeBase Performance & Redis Evaluation Report

## Query Count & Index Verification
- `getOwnerDashboardStats()` executes **2 SQL statements** regardless of whether an owner has 1, 10, or 50 projects (1 `JOIN` query for project snapshots + 1 `IN (...)` batch query for 14-day run histories, grouped in memory).
- `decideHeartbeat()` executes **3 SQL statements** total (1 token digest lookup + 1 D1 `batch` of `last_contact` update and atomic `claim`).
- `listMonitoringChecks()` uses cursor-based pagination (`checked_at < ?`) backed by composite index `monitoring_project_time(project_id, checked_at DESC)`. `EXPLAIN QUERY PLAN` confirms `SEARCH` using index with zero `TEMP B-TREE` sorts.
- `cleanupExpiredRuns()` deletes expired runs (>14 days) in indexed batches of 200 using `runs_cleanup(started)`.

## Redis Decision: **Deferred (Not Required)**
- **Coordination & Leases**: Cloudflare D1 atomic `INSERT ... ON CONFLICT DO UPDATE` owns the 60-second lease; Redis is unnecessary and would add a failure mode.
- **Activity Suppression**: 5-minute warm-instance suppression in `src/client.ts` handles burst reduction in memory; occasional cold-start duplicates are idempotent in D1.
- **Rate Limiting**: In-memory per-isolate rate limiter in `src/cloud/router.ts` protects against bursts without external state.
- **Future Trigger**: Introduce Redis only if measured cross-isolate dashboard read latency exceeds SLA or cross-POP distributed rate limiting becomes necessary.
