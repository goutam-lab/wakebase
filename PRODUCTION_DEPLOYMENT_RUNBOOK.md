# WakeBase Production Deployment & Recovery Runbook

*Do not execute against `wakebase-prod` / `wakebase-staging` until the ongoing inactivity test is complete or explicitly authorized.*

## 1. Pre-Deployment Backup & Migration Sequence
1. Record current D1 Time Travel bookmark before schema changes:
   ```sh
   npx wrangler d1 time-travel info wakebase-prod --env production
   ```
2. Export a logical SQLite backup:
   ```sh
   npx wrangler d1 export wakebase-prod --env production --remote --output wakebase-prod-backup.sql
   ```
3. Apply `0003_observability.sql` (additive; preserves `projects`, `runs`, and `project_configs` with `log_retention_days = 30`):
   ```sh
   npx wrangler d1 migrations apply wakebase-prod --env production --remote
   ```
4. Deploy updated Worker:
   ```sh
   npx wrangler deploy --env production
   ```

## 2. Worker Rollback Procedure
If the new Worker version exhibits errors:
```sh
npx wrangler rollback --env production
```
*(Or deploy the previous known-good Version ID `2afbc36a-d873-4aae-a5b8-e9a9fa813fc8` via `npx wrangler versions deploy`.)*

## 3. Database Recovery Plan
1. Restore D1 to the pre-migration bookmark using Time Travel:
   ```sh
   npx wrangler d1 time-travel restore wakebase-prod --env production --bookmark <BOOKMARK>
   ```
2. Re-apply any token revocations or project deletions issued after the restored bookmark before resuming traffic.

## 4. Post-Deployment Verification (Read-Only)
1. Verify Worker health:
   ```sh
   curl -s https://wakebase-cloud-prod.goutam54401.workers.dev/v1/health
   ```
2. Verify D1 schema includes `scheduler_executions` and `maintenance_executions` without altering existing `projects` timestamps:
   ```sh
   npx wrangler d1 execute wakebase-prod --env production --remote --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
   ```
3. Verify `GET /v1/maintenance` and `GET /v1/projects/:id/executions` return `200` with owner bearer token.
