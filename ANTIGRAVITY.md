# Antigravity prompts

Open the extracted WakeBase directory as a workspace. Paste one prompt at a time. Read the diff and test output before advancing.

## 01 · Harden the installer

Read AGENTS.md and all referenced documents. Run the baseline tests. Implement the first day local CLI tasks. Add a true redacted change preview, malformed-config and symlink tests, interrupted-write protection and unsupported Next.js configuration checks. Preserve existing schedules. Make doctor explain known and unknown states. Work only on disposable fixtures. Show test output and list anything requiring live verification.

## 02 · Prove the scheduled path

Follow AGENTS.md. Add a real local Next.js App Router fixture with a pinned lockfile and a production build check. Cover valid and wrong cron authorization, no-store headers, timeouts and retry counts through mocked transport. Check trailing slashes, middleware, and accidental credential output. Prepare a staging runbook. Do not deploy or handle real secrets.

## 03 · Validate the idle-only design

Follow AGENTS.md. Implement a local TypeScript decision adapter around the supplied SQL with injected clock and typed results. Do not enable cloud pairing. Add tests for 120 hours, app activity, concurrent claims, stale result, midnight rollover, D1 outage and two-project isolation. Demonstrate a constant query count over 1, 10 and 50 simulated projects. Report provider-specific differences.

## 04 · Review

Review the diff against WB-01 through WB-12 and SECURITY.md. Run every available test. Produce a release evidence table and a concise demo script. Keep any missing deployment, RLS or cloud evidence marked unverified. Do not publish.
