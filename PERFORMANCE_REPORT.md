# WakeBase Performance & Scalability Report

## Local Benchmarks (`tests/benchmark.ts`, Node 24 + `node:sqlite`)
*Note: Local SQLite in-memory benchmarks measure query count, algorithmic scaling, and worker memory overhead; they do not include Cloudflare D1 network/storage latency.*

| Projects | Dashboard Items (Page) | Dashboard SQL Queries | Dashboard Latency | Heartbeat Decision Queries | Heartbeat Decision Latency | 20x Concurrent Claims | Cleanup Batch (200 rows) | Process RSS |
|---|---|---|---|---|---|---|---|---|
| 100 | 50 | 2 | 0.66 ms | 2 | 3.43 ms | 1 pending / 19 duplicate | 0.13 ms | 57.3 MB |
| 1,000 | 50 | 2 | 0.77 ms | 2 | 0.27 ms | 1 pending / 19 duplicate | 0.20 ms | 58.5 MB |
| 10,000 | 50 | 2 | 4.66 ms | 2 | 0.28 ms | 1 pending / 19 duplicate | 0.23 ms | 66.9 MB |

## Cloudflare Free-Tier Capacity Estimate
- **Cloudflare Workers Free Tier**: 100,000 requests/day, 10 ms CPU time per invocation.
  - At 1,000 active projects averaging 20 activity signals/day + 1 daily decision/day: ~21,000 Worker requests/day (~21% of free tier).
- **Cloudflare D1 Free Tier**: 5,000,000 rows read/day, 100,000 rows written/day.
  - `POST /v1/activity`: 1 indexed token lookup + 1 primary-key update (1 row written).
  - `POST /v1/decision`: 1 token lookup + 1 `last_contact` update + 1 `runs` upsert (2 rows written).
  - At 1,000 projects with 20 activity signals/day: ~23,000–25,000 rows written/day (~25% of D1 free-tier daily write quota). At 10,000 projects, D1 free-tier 100k writes/day would be exceeded if all 10k projects report 20 activity signals/day (would require Workers Paid \$5/mo or increasing client-side suppression window).

## Redis Evaluation
**Conclusion: Redis is NOT required.**
- D1 conditional writes (`INSERT ... ON CONFLICT DO UPDATE`) already guarantee 1 pending lease under 20x concurrent calls (`1 pending / 19 duplicate`).
- `src/client.mjs` suppresses activity bursts in memory for 5 minutes per warm instance.
- `src/cloud/router.ts` rate-limits per isolate in memory. Adding Redis would introduce an external dependency, cost, and failure mode without solving any measured bottleneck.
