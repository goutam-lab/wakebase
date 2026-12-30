# Activity-aware checks

A daily cron invocation asks “is a read due?” A recent successful app signal can answer that question without another Supabase read. Scheduled mode remains available without pairing.

## Pair once

Complete [scheduled setup](../../ONBOARDING.md) first. Ask your WakeBase operator for a trusted HTTPS Worker URL and a one-use project invite. The npm package alone does not create a hosted account or issue invites.

1. Export `WAKEBASE_CLOUD_URL` locally. Keep the Supabase variables set and demo mode off.
2. In a private shell, use `npx wakebase connect --invite "$WB_INVITE"` with a securely supplied environment value. In PowerShell use `$env:WB_INVITE`. Arguments can be visible to other processes.
3. The CLI checks the sentinel, sends the invite and Supabase URL, then prints a project token once. Store it as `WAKEBASE_PROJECT_TOKEN`. Clear the invite and protect terminal history.
4. Set **both** cloud variables on the server and in the local shell for status checks. A missing value falls back to scheduled reads. An unavailable cloud decision with both values set returns `unknown`.

## Wrap the existing server client

Add this in a server-only module where your app already creates its Supabase client. Keep any request-specific authentication logic. Do not expose a project token to browser code.

```js
import { wrapSupabaseClient } from 'wakebase/client'

export function trackActivity(rawClient) {
  return wrapSupabaseClient(rawClient, {
    cloudUrl: process.env.WAKEBASE_CLOUD_URL,
    projectToken: process.env.WAKEBASE_PROJECT_TOKEN
  })
}
```

Use the returned client for server queries. Awaited `from` and `rpc` calls can trigger signals. Browser requests, Auth, Storage and unwrapped clients are outside this measurement. The wrapper suppresses repeat sends for five minutes per token per warm instance. It starts the window before delivery succeeds. Supply the optional `waitUntil` callback when the host supports extending request lifetime. A lost signal can lead to an extra probe.

## Verify the behavior

Deploy. Issue a successful server query on a test project, then run `npx wakebase status` and `npx wakebase logs`. Look for a new app timestamp. At the next scheduled decision, expect a skip with unchanged probe time. To measure inactivity, avoid further test queries and manual probes.

![Observed and projected daily checks](assets/timeline.png)

**Example in India Standard Time.** In the maintainer's staging report, the last app query was at 20:48:55 on 28 December. The 29 and 30 December decisions both recorded skips. At 120 hours the threshold lands at 20:48:55 on 2 January, after that day's scheduled window. The first eligible run is therefore 3 January if nothing else changes. The graphic's hollow points are a forecast.
