# Two-day release plan

Aim for a working personal demo in two focused eight-hour days. Use elapsed hours from start. Schedule the deployment on day one to allow a real unattended run. Keep the 14-day pilot separate.

| Time | Deliverable | Exit condition |
|---|---|---|
| Day 1 · 0–1 h | Extract archive, create local branch, run baseline tests | All tests pass with Node 24 and Python 3.12 |
| 1–3 h | Add configuration conflict tests, missing-secret diagnostics and dry-run diff | Existing schedules preserved and unsupported apps fail clearly |
| 3–5 h | Create disposable Next.js fixture and staging sentinel, check RLS and actual build | Valid read succeeds, empty response fails, build passes |
| 5–6 h | Deploy an authorized personal test project to production | Route rejects unauthenticated GET, authorized manual check succeeds |
| 6–8 h | Check redirects and middleware, record deployment time, improve doctor | First scheduled window identified and no credentials in logs |
| Day 2 · 0–2 h | Verify latest scheduled run or flag pending, test removal and reinstall | Production evidence separated from manual results |
| 2–4 h | Implement local decision adapter with injected clock and mocked D1 | Active, due, stale, missing-state and retry cases reproduced |
| 4–6 h | Test query counts, authorization and malformed configuration | Attach results, correct failures, run clean-room installation |
| 6–8 h | Record short demo and review release notes, limitations and rollback | Private preview tagged locally only after review |

**Cut order if behind** — Drop dashboard, Redis, badges, notifications, hosted pairing and public npm publication. Preserve safe install, auth, real read, diagnostics and removal. If scheduled evidence is missing, label the demo manual-only until confirmed.

## Demo script

1. Preview installation in a clean fixture. Show the existing schedule remains.
2. Apply twice and show the second change set is empty.
3. Show the unauthorized route response and a successful manual test without displaying headers.
4. Show a real scheduled log with UTC timestamp if available. Otherwise mark it pending.
5. Run SQLite tests for a simulated five-day boundary. Clearly identify the simulation.
6. Demonstrate refusal to remove a modified file. Restore the fixture, remove the integration and redeploy.

## Release evidence

Record commit, runtime, fixture version, sanitized build output, UTC deployment time, scheduled receipt, query-count results, secret review, test counts and remaining risks. Mark each as passed, failed or unverified. A working two-day demo cannot validate long-term pause prevention.
