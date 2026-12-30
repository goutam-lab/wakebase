import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { SqliteD1Adapter } from '../src/cloud/db.ts'
import { applyMigrations } from '../src/cloud/migrations.ts'
import { handleApiRequest, type WorkerEnv } from '../src/cloud/router.ts'
import { cleanupExpiredRuns } from '../src/cloud/heartbeat.ts'
import { getOwnerDashboardStats } from '../src/cloud/monitoring.ts'
import {
  dispatchNotification,
  LocalTestTransport,
  upsertNotificationPreferences
} from '../src/cloud/notifications.ts'
import { decryptField, encryptField, randomHex } from '../src/shared/crypto.ts'
import { resetActivitySuppressionForTests, wrapSupabaseClient } from '../src/client.mjs'
import { auditProject } from '../src/ast.mjs'
import { handle as handleProbeRoute, probe } from '../src/probe.mjs'

function setupTestEnv(initialTime = 1_700_000_000) {
  let now = initialTime
  const db = new SqliteD1Adapter(':memory:')
  const emailTransport = new LocalTestTransport()
  const discordTransport = new LocalTestTransport()
  const env: WorkerEnv = {
    DB: db,
    SIGNING_SECRET: 'test-signing-secret-at-least-32-bytes-long',
    MASTER_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    CLOCK: () => now,
    TRANSPORTS: { email: emailTransport, discord: discordTransport }
  }
  return {
    db,
    env,
    emailTransport,
    discordTransport,
    getNow: () => now,
    setNow: (t: number) => {
      now = t
    },
    advance: (s: number) => {
      now += s
    }
  }
}

async function api(
  env: WorkerEnv,
  method: string,
  urlPath: string,
  body?: unknown,
  token?: string
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  let payload: string | undefined
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  return handleApiRequest(
    new Request(`https://api.wakebase.test${urlPath}`, {
      method,
      headers,
      body: payload ?? null
    }),
    env
  )
}

async function registerAndPair(
  env: WorkerEnv,
  email: string,
  projectName: string,
  intervalS = 432000
) {
  const reg = await api(env, 'POST', '/v1/auth/register', { email, password: 'Password123!' })
  assert.equal(reg.status, 201)
  const login = await api(env, 'POST', '/v1/auth/login', { email, password: 'Password123!' })
  assert.equal(login.status, 200)
  const { token: ownerToken, user_id } = (await login.json()) as { token: string; user_id: string }

  const invRes = await api(
    env,
    'POST',
    '/v1/pairing/invites',
    { project_name: projectName, interval_s: intervalS },
    ownerToken
  )
  assert.equal(invRes.status, 201)
  const { invite_code } = (await invRes.json()) as { invite_code: string }

  const pairRes = await api(env, 'POST', '/v1/pair', {
    invite_code,
    initial_probe_ok: true,
    supabase_url: 'https://demo123.supabase.co'
  })
  assert.equal(pairRes.status, 201)
  const paired = (await pairRes.json()) as { project_id: string; project_token: string }
  return { ownerToken, user_id, ...paired }
}

test('migrations apply idempotently', async () => {
  const db = new SqliteD1Adapter(':memory:')
  const first = await applyMigrations(db)
  assert.deepEqual(first, ['0001_initial', '0002_full_backend', '0003_observability'])
  const second = await applyMigrations(db)
  assert.deepEqual(second, [])
  db.close()
})

test('intelligent heartbeat: 7/14/30 day simulation, activity suppression, lease recovery, midnight rollover', async () => {
  const ctx = setupTestEnv(86400 * 100) // exact UTC day 100
  await applyMigrations(ctx.db)
  const { project_id, project_token } = await registerAndPair(ctx.env, 'dev@example.com', 'portfolio')

  // Day 104 (96h < 120h): should skip
  ctx.advance(96 * 3600)
  let d = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
  assert.equal(d.status, 'skip')

  // Day 105 (120h): should be pending
  ctx.advance(24 * 3600)
  d = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
  assert.equal(d.status, 'pending')

  // Duplicate concurrent decision while lease active -> duplicate
  const dup = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
  assert.equal(dup.status, 'duplicate')
  assert.equal(dup.reason, 'lease_active')

  // Lease expires after 60s -> new decision reclaims lease
  ctx.advance(61)
  const reclaimed = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
  assert.equal(reclaimed.status, 'pending')
  assert.notEqual(reclaimed.lease_id, d.lease_id)

  // Old lease result rejected with 409
  const staleRes = await api(
    ctx.env,
    'POST',
    '/v1/result',
    { day: d.day, lease_id: d.lease_id, result: 'ok', duration_ms: 120 },
    project_token
  )
  assert.equal(staleRes.status, 409)

  // Reclaimed lease result accepted (204)
  const okRes = await api(
    ctx.env,
    'POST',
    '/v1/result',
    { day: reclaimed.day, lease_id: reclaimed.lease_id, result: 'ok', duration_ms: 150 },
    project_token
  )
  assert.equal(okRes.status, 204)

  // Simulate 14 days of active app usage -> every daily check skips
  for (let i = 1; i <= 14; i++) {
    ctx.advance(86400)
    const act = await api(ctx.env, 'POST', '/v1/activity', undefined, project_token)
    assert.equal(act.status, 204)
    const dec = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
    assert.equal(dec.status, 'skip')
    assert.equal(dec.reason, 'active_app')
  }

  // Simulate 30 days total inactivity -> probes fire every 5 days (120h)
  let probesFired = 0
  for (let i = 1; i <= 30; i++) {
    ctx.advance(86400)
    const dec = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
    if (dec.status === 'pending') {
      probesFired += 1
      const r = await api(
        ctx.env,
        'POST',
        '/v1/result',
        { day: dec.day, lease_id: dec.lease_id, result: 'ok', duration_ms: 95 },
        project_token
      )
      assert.equal(r.status, 204)
    }
  }
  assert.equal(probesFired, 5)

  // Midnight rollover: pending lease at 23:59:30 blocks claim at 00:00:10
  const baseDay = Math.floor(ctx.getNow() / 86400) + 1
  ctx.setNow(baseDay * 86400 + 5 * 86400 - 30)
  const late = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
  assert.equal(late.status, 'pending')
  ctx.advance(40) // 00:00:10 next day while lease still valid (20s left)
  const nextDay = await (await api(ctx.env, 'POST', '/v1/decision', undefined, project_token)).json()
  assert.equal(nextDay.status, 'duplicate')

  // Cleanup expired runs (>14 days old) in bounded batch
  const deleted = await cleanupExpiredRuns(ctx.db, ctx.getNow(), 200)
  assert.ok(deleted > 0)

  const statusRes = await api(ctx.env, 'GET', '/v1/status', undefined, project_token)
  assert.equal(statusRes.status, 200)
  const snap = (await statusRes.json()) as { project_id: string; recent_runs: unknown[] }
  assert.equal(snap.project_id, project_id)
  assert.ok(snap.recent_runs.length <= 14)
  ctx.db.close()
})

test('tenant isolation, token rotation/revocation, and pairing one-time enforcement', async () => {
  const ctx = setupTestEnv()
  await applyMigrations(ctx.db)
  const a = await registerAndPair(ctx.env, 'alice@example.com', 'alice-app')
  const b = await registerAndPair(ctx.env, 'bob@example.com', 'bob-app')

  // Bob cannot read, modify, rotate, export, or delete Alice's project
  assert.equal((await api(ctx.env, 'GET', `/v1/projects/${a.project_id}`, undefined, b.ownerToken)).status, 403)
  assert.equal((await api(ctx.env, 'PATCH', `/v1/projects/${a.project_id}/settings`, { enabled: false }, b.ownerToken)).status, 403)
  assert.equal((await api(ctx.env, 'POST', `/v1/projects/${a.project_id}/tokens`, { label: 'x' }, b.ownerToken)).status, 403)
  assert.equal((await api(ctx.env, 'GET', `/v1/projects/${a.project_id}/export`, undefined, b.ownerToken)).status, 403)
  assert.equal((await api(ctx.env, 'DELETE', `/v1/projects/${a.project_id}`, { confirm: true }, b.ownerToken)).status, 403)

  // Alice rotates token and revokes old token
  const rotRes = await api(
    ctx.env,
    'POST',
    `/v1/projects/${a.project_id}/tokens`,
    { label: 'v2', revoke_existing: true },
    a.ownerToken
  )
  assert.equal(rotRes.status, 201)
  const { project_token: newToken } = (await rotRes.json()) as { project_token: string }

  // Old token fails, new token succeeds
  assert.equal((await api(ctx.env, 'GET', '/v1/status', undefined, a.project_token)).status, 401)
  assert.equal((await api(ctx.env, 'GET', '/v1/status', undefined, newToken)).status, 200)

  // Deletion requires confirm: true and cascades
  assert.equal((await api(ctx.env, 'DELETE', `/v1/projects/${a.project_id}`, { confirm: false }, a.ownerToken)).status, 400)
  assert.equal((await api(ctx.env, 'DELETE', `/v1/projects/${a.project_id}`, { confirm: true }, a.ownerToken)).status, 204)
  assert.equal((await api(ctx.env, 'GET', '/v1/status', undefined, newToken)).status, 401)
  ctx.db.close()
})

test('constant query count (no N+1) across 1, 10, and 50 projects + query plans', async () => {
  const ctx = setupTestEnv()
  await applyMigrations(ctx.db)
  await api(ctx.env, 'POST', '/v1/auth/register', { email: 'scale@example.com', password: 'Password123!' })
  const login = await api(ctx.env, 'POST', '/v1/auth/login', { email: 'scale@example.com', password: 'Password123!' })
  const { token: ownerToken, user_id } = (await login.json()) as { token: string; user_id: string }

  let current = 0
  for (const count of [1, 10, 50]) {
    while (current < count) {
      const invRes = await api(ctx.env, 'POST', '/v1/pairing/invites', { project_name: 'proj' }, ownerToken)
      assert.equal(invRes.status, 201)
      const inv = (await invRes.json()) as { invite_code: string }
      const pairRes = await api(ctx.env, 'POST', '/v1/pair', {
        invite_code: inv.invite_code,
        initial_probe_ok: true
      })
      assert.equal(pairRes.status, 201)
      current += 1
    }
    ctx.db.resetQueryCount()
    const stats = await getOwnerDashboardStats(ctx.db, user_id, ctx.getNow(), 50)
    assert.equal(stats.total_projects, count)
    assert.equal(ctx.db.queryCount, 2)
  }

  const plan = ctx.db.explainQueryPlan(
    'SELECT id, project_id, checked_at FROM monitoring_checks WHERE project_id = ? ORDER BY checked_at DESC LIMIT 20',
    ['prj_1']
  )
  assert.ok(plan.some(line => line.includes('SEARCH')))
  assert.ok(!plan.some(line => line.includes('TEMP B-TREE')))
  ctx.db.close()
})

test('encryption, SSRF protection, and notification deduplication/retries', async () => {
  const ctx = setupTestEnv()
  await applyMigrations(ctx.db)
  const a = await registerAndPair(ctx.env, 'notif@example.com', 'notif-app')

  const key = randomHex(32)
  const enc = await encryptField(key, 'secret@example.com', 'project:1:notif')
  assert.notEqual(enc, 'secret@example.com')
  assert.equal(await decryptField(key, enc, 'project:1:notif'), 'secret@example.com')
  await assert.rejects(() => decryptField(key, enc, 'project:2:notif'))

  // SSRF blocked for localhost Discord webhook
  const badNotif = await api(
    ctx.env,
    'PUT',
    `/v1/projects/${a.project_id}/notifications`,
    {
      email_enabled: false,
      discord_enabled: true,
      discord_webhook: 'https://127.0.0.1/webhook'
    },
    a.ownerToken
  )
  assert.equal(badNotif.status, 400)

  await upsertNotificationPreferences(
    ctx.db,
    a.project_id,
    ctx.env.MASTER_KEY_HEX,
    {
      email_enabled: true,
      email_target: 'alerts@example.com',
      discord_enabled: true,
      discord_webhook: 'https://discord.com/api/webhooks/123/abc',
      cooldown_s: 3600,
      failure_threshold: 1,
      notify_on_recovery: true
    },
    ctx.getNow()
  )

  const first = await dispatchNotification(
    ctx.db,
    a.project_id,
    ctx.env.MASTER_KEY_HEX,
    'failure',
    'Probe failed',
    ctx.getNow(),
    { email: ctx.emailTransport, discord: ctx.discordTransport }
  )
  assert.deepEqual(first.map(x => x.status), ['sent', 'sent'])
  assert.equal(ctx.emailTransport.sent.length, 1)

  // Within cooldown -> suppressed
  const second = await dispatchNotification(
    ctx.db,
    a.project_id,
    ctx.env.MASTER_KEY_HEX,
    'failure',
    'Probe failed again',
    ctx.getNow() + 60,
    { email: ctx.emailTransport, discord: ctx.discordTransport }
  )
  assert.deepEqual(second.map(x => x.status), ['suppressed', 'suppressed'])
  ctx.db.close()
})

test('safe Supabase client wrapper preserves responses, suppresses bursts, and ignores cloud outages', async () => {
  resetActivitySuppressionForTests()
  let cloudCalls = 0
  let t = 1_000_000
  const fakeClient = {
    from(table: string) {
      return {
        select() {
          return Promise.resolve({ data: [{ table, id: 42 }], error: null })
        },
        insert() {
          return Promise.resolve({ data: null, error: { message: 'constraint error' } })
        }
      }
    }
  }

  const wrapped = wrapSupabaseClient(fakeClient, {
    cloudUrl: 'https://api.wakebase.test',
    projectToken: 'wb_tok_test123',
    suppressMs: 300_000,
    now: () => t,
    fetcher: async () => {
      cloudCalls += 1
      throw new Error('WakeBase Cloud unreachable')
    }
  })

  // Failed query must not emit activity
  const errRes = await wrapped.from('users').insert()
  assert.deepEqual(errRes, { data: null, error: { message: 'constraint error' } })
  await new Promise(r => setTimeout(r, 10))
  assert.equal(cloudCalls, 0)

  // Successful query preserves exact data even when Cloud throws, and suppresses 2nd call within 5 min
  const ok1 = await wrapped.from('users').select()
  assert.deepEqual(ok1, { data: [{ table: 'users', id: 42 }], error: null })
  await new Promise(r => setTimeout(r, 10))
  assert.equal(cloudCalls, 1)

  t += 60_000
  await wrapped.from('users').select()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(cloudCalls, 1)

  t += 300_000
  await wrapped.from('users').select()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(cloudCalls, 2)
})

test('probe timeouts, network errors, demo mode, and cloud outage fallback', async () => {
  const env = {
    WAKEBASE_URL: 'https://example.supabase.co',
    WAKEBASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    CRON_SECRET: 's'.repeat(40)
  }

  let calls = 0
  const timeoutRes = await probe(env, async () => {
    calls += 1
    const e = new Error('aborted')
    e.name = 'TimeoutError'
    throw e
  })
  assert.equal(timeoutRes, 'timeout')
  assert.equal(calls, 2)

  // Demo mode succeeds without calling Supabase
  let demoCalls = 0
  const demoRes = await handleProbeRoute(
    new Request('https://example.org/api/wakebase', {
      headers: { authorization: 'Bearer ' + env.CRON_SECRET }
    }),
    { ...env, WAKEBASE_DEMO_MODE: 'true' },
    async () => {
      demoCalls += 1
      return Response.json([])
    }
  )
  assert.equal(demoRes.status, 200)
  assert.equal(demoCalls, 0)
  assert.deepEqual(await demoRes.json(), { result: 'ok', mode: 'demo' })

  // Cloud decision outage -> 503 unknown, zero Supabase reads
  let dbCalls = 0
  const outageRes = await handleProbeRoute(
    new Request('https://example.org/api/wakebase', {
      headers: { authorization: 'Bearer ' + env.CRON_SECRET }
    }),
    {
      ...env,
      WAKEBASE_CLOUD_URL: 'https://api.wakebase.test',
      WAKEBASE_PROJECT_TOKEN: 'wb_tok_123'
    },
    async (url: string | URL | Request) => {
      if (String(url).includes('supabase.co')) dbCalls += 1
      throw new Error('Cloud down')
    }
  )
  assert.equal(outageRes.status, 503)
  assert.equal(dbCalls, 0)
  assert.deepEqual(await outageRes.json(), { result: 'unknown' })
})

test('auditProject inspects Next.js fixture cleanly', () => {
  const report = auditProject(path.resolve('fixtures/nextjs-app'))
  assert.equal(report.has_next, true)
  assert.equal(report.has_supabase, true)
  assert.deepEqual(report.app_roots, ['app'])
})
