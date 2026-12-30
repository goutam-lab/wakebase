# Troubleshooting

Start with the smallest relevant check. During an inactivity experiment, inspect Cloud history first. A direct test creates database activity.

| What you see | What to check | Next action |
|---|---|---|
| Homepage works, data is missing | Look at the last confirmed read and its time | If the probe passed, check the affected feature's session and permissions separately. |
| `configuration` | Project URL and key format | Use the bare HTTPS origin without a trailing slash and the matching publishable key. |
| `denied` | Supabase returned 401 or 403 | Confirm project and key match. Review the sentinel grants and RLS. Keep RLS on. |
| `unexpected` | Response did not contain exactly the expected row, or was redirected | Verify table name, integer ID 1 and read policy. Check middleware and routing. |
| `timeout` or `network` | Read took too long or the request failed | Check project availability, DNS and latency before changing timeouts. |
| `upstream` or `rate_limited` | Provider 5xx or HTTP 429 | Review provider status and quotas. Avoid repeated manual requests. |
| `401 unauthorized` on the Next.js route | A browser lacks cron authorization | Expected for direct visits. For scheduled failures check production CRON_SECRET, minimum 32 characters, then redeploy. |
| No scheduled request | Wrong deployment, schedule, redirect or cached response | Confirm production schedule, no redirects and a dynamic route. [Vercel diagnostics](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs). |
| `skipped` | Recent activity or duplicate decision | Compare last contact, last probe and next eligibility. No read is expected. |
| `unknown` from the route | Cloud decision failed or was invalid | Verify the trusted Worker origin, token and service availability. |
| `ok` but no new history | Direct test, demo mode, missing cloud variable or failed result reporting | Check that both cloud variables are present. Compare run history and application logs. |
| App timestamp stays old | Wrong client or suppressed activity signal | Verify server-side wrapper and background delivery. Retest after five minutes on a separate fixture. |
| Removal refused | Edited route, manifest or cron entry | Review the installation diff. Do not overwrite user changes to force removal. |

## Report a reproducible problem

Include the WakeBase and Node versions, OS, Next.js app layout, mode, UTC timestamps, expected behavior, actual output and minimal reproduction steps. Remove URLs containing identifiers, tokens, emails and real data. [Open an issue](https://github.com/goutam-lab/wakebase/issues) for non-sensitive bugs.
