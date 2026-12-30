import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SqliteD1Adapter } from '../src/cloud/db.ts'
import { applyMigrations } from '../src/cloud/migrations.ts'
import { handleApiRequest, type WorkerEnv } from '../src/cloud/router.ts'
import { runScheduledMaintenance } from '../src/cloud/worker.ts'
import { handle as handleProbeRoute } from '../src/probe.mjs'

test('observability: scheduler history, source, skip/failure/recovery linking, retention, and maintenance logs', async t => {
  let now = 86400 * 300
  const db = new SqliteD1Adapter(':memory:')
  t.after(() => db.close())
  await applyMigrations(db)

  const env: WorkerEnv = {
    DB: db,
    SIGNING_SECRET: 'obs-signing-secret-at-least-32-bytes-long',
    MASTER_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    CLOCK: () => now
  }

  const call = (m: string, p: string, b?: unknown, tok?: string) =>
    handleApiRequest(
      new Request(`https://api.wakebase.test${p}`, {
        method: m,
        headers: {
          ...(tok ? { authorization: `Bearer ${tok}` } : {}),
          ...(b !== undefined ? { 'content-type': 'application/json' } : {})
        },
        body: b !== undefined ? JSON.stringify(b) : null
      }),
      env
    )

  await call('POST', '/v1/auth/register', { email: 'obs@example.com', password: 'Password123!' })
  const { token: ownerToken } = (await (
    await call('POST', '/v1/auth/login', { email: 'obs@example.com', password: 'Password123!' })
  ).json()) as { token: string }
  const { invite_code } = (await (
    await call('POST', '/v1/pairing/invites', { project_name: 'obs-app' }, ownerToken)
  ).json()) as { invite_code: string }
  const { project_id, project_token } = (await (
    await call('POST', '/v1/pair', { invite_code, initial_probe_ok: true })
  ).json()) as { project_id: string; project_token: string }

  // Configure 7-day retention
  assert.equal(
    (await call('PATCH', `/v1/projects/${project_id}/settings`, { log_retention_days: 7 }, ownerToken)).status,
    200
  )

  const cronEnv = {
    WAKEBASE_URL: 'https://example.supabase.co',
    WAKEBASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    CRON_SECRET: 's'.repeat(40),
    WAKEBASE_CLOUD_URL: 'https://api.wakebase.test',
    WAKEBASE_PROJECT_TOKEN: project_token,
    WAKEBASE_EXECUTION_SOURCE: 'vercel_cron'
  }

  // 1. Spoofed X-WakeBase-Source without vercel-cron User-Agent becomes worker_api
  now += 86400
  const skipRes = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    async (u, init) => handleApiRequest(new Request(String(u), init), env)
  )
  assert.equal(skipRes.status, 200)

  // 2. Failed run at 120h with vercel-cron User-Agent -> vercel_cron
  now += 120 * 3600
  const failRes = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    async (u, init) => {
      if (String(u).startsWith('https://api.wakebase.test')) {
        const headers = new Headers(init?.headers)
        headers.set('user-agent', 'vercel-cron/1.0')
        return handleApiRequest(new Request(String(u), { ...init, headers }), env)
      }
      return Response.json([], { status: 403 })
    }
  )
  assert.equal(failRes.status, 503)

  // 3. Recovery run at +120h with vercel-cron User-Agent -> vercel_cron
  now += 120 * 3600 + 5
  const recRes = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    async (u, init) => {
      if (String(u).startsWith('https://api.wakebase.test')) {
        const headers = new Headers(init?.headers)
        headers.set('user-agent', 'vercel-cron/1.0')
        return handleApiRequest(new Request(String(u), { ...init, headers }), env)
      }
      return Response.json([{ id: 1 }])
    }
  )
  assert.equal(recRes.status, 200)

  // Re-login after 11 days
  const { token: freshOwner } = (await (
    await call('POST', '/v1/auth/login', { email: 'obs@example.com', password: 'Password123!' })
  ).json()) as { token: string }

  // Verify paginated executions (1 query, indexed)
  const execPage = (await (
    await call('GET', `/v1/projects/${project_id}/executions?limit=2`, undefined, freshOwner)
  ).json()) as {
    items: Array<{ id: string; source: string; decision: string; skip_reason: string | null; failure_reason: string | null; recovery_of_id: string | null }>
    next_cursor: string | null
  }
  assert.equal(execPage.items.length, 2)
  assert.ok(execPage.next_cursor)
  assert.equal(execPage.items[0]?.decision, 'ok')
  assert.equal(execPage.items[0]?.source, 'vercel_cron')
  assert.ok(execPage.items[0]?.recovery_of_id)
  assert.equal(execPage.items[1]?.decision, 'failed')
  assert.equal(execPage.items[1]?.failure_reason, 'denied')
  assert.equal(execPage.items[0]?.recovery_of_id, execPage.items[1]?.id)

  const page2 = (await (
    await call(
      'GET',
      `/v1/projects/${project_id}/executions?limit=2&cursor=${execPage.next_cursor}`,
      undefined,
      freshOwner
    )
  ).json()) as { items: Array<{ source: string; decision: string }> }
  assert.equal(page2.items[0]?.decision, 'skipped')
  assert.equal(page2.items[0]?.source, 'worker_api')

  // Verify recoveries endpoint
  const recPage = (await (
    await call('GET', `/v1/projects/${project_id}/recoveries?limit=10`, undefined, freshOwner)
  ).json()) as { items: Array<{ decision: string }> }
  assert.equal(recPage.items.length, 2)

  // Verify maintenance execution & 7-day retention cleanup (all 3 logs are > 7 days old)
  now += 8 * 86400
  const maint = await runScheduledMaintenance(env)
  assert.equal(maint.deleted_scheduler_logs, 3)

  const { token: freshOwner2 } = (await (
    await call('POST', '/v1/auth/login', { email: 'obs@example.com', password: 'Password123!' })
  ).json()) as { token: string }

  const maintList = (await (
    await call('GET', '/v1/maintenance?limit=10', undefined, freshOwner2)
  ).json()) as { items: Array<{ deleted_scheduler_logs: number; status: string }> }
  assert.equal(maintList.items.length, 1)
  assert.equal(maintList.items[0]?.deleted_scheduler_logs, 3)
  assert.equal(maintList.items[0]?.status, 'ok')
})
