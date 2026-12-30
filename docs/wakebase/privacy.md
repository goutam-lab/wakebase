# Data boundaries and operational safety

## What leaves the application?

| Destination | What the published client sends |
|---|---|
| Supabase | Project publishable key and the fixed sentinel query. Your normal application queries still go directly to Supabase. |
| Worker during pairing | One-use invite, initial-check success flag and Supabase project URL. The URL identifies the project. |
| Worker during activity | Project bearer token and an empty POST. The wrapper does not forward query text, returned records or app user IDs. |
| Worker during a check | Project bearer token, source label and, when reporting, the lease, UTC day, result code and elapsed milliseconds. |
| Owner management | Owner bearer token, project ID and the requested settings or deletion confirmation. |

The Worker can see activity timing and standard request metadata. Use a trusted endpoint. Scheduled mode needs no Worker. To keep it independent, omit both cloud variables and the optional wrapper.

## Protect access

- Keep cron, owner and project tokens in separate server-only settings. The owner token belongs only in a trusted administrative shell. Never use a public browser prefix for secrets.
- The publishable key is designed for public use. The [Supabase key model](https://supabase.com/docs/guides/api/api-keys) relies on database permissions. Review anonymous access and keep RLS enabled. The sentinel contains one non-sensitive constant.
- Avoid shared terminals when pairing. The CLI prints the token once. Redact screenshots, shell recordings, invite arguments and logs.
- The cron secret authorizes the request. A source header or user agent is only a hint. Treat unexpected source labels as inconclusive.
- If a credential leaks, revoke or rotate it with the appropriate operator, update deployments, then verify the previous credential no longer works. Review other routes sharing the same cron secret first.

## Data lifecycle

Removing local files does not delete the remote project, cloud history or Supabase table. Confirm the operator's applicable retention and backup policy before enrolling sensitive workloads. The public package alone cannot establish how a specific Worker is configured.
