import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SqliteD1Adapter } from '../src/cloud/db.ts'
import { applyMigrations } from '../src/cloud/migrations.ts'
import { handleApiRequest, type WorkerEnv } from '../src/cloud/router.ts'
import { LocalTestTransport, upsertNotificationPreferences } from '../src/cloud/notifications.ts'
import { resetActivitySuppressionForTests, wrapSupabaseClient } from '../src/client.mjs'
import { handle as handleProbeRoute } from '../src/probe.mjs'

async function createHarness(start = 86400 * 200) {
  let now = start
  const db = new SqliteD1Adapter(':memory:')
  await applyMigrations(db)
  const email = new LocalTestTransport()
  const discord = new LocalTestTransport()
  const env: WorkerEnv = {
    DB: db,
    SIGNING_SECRET: 'val-signing-secret-at-least-32-bytes-long',
    MASTER_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    CLOCK: () => now,
    TRANSPORTS: { email, discord }
  }
  const call = (m: string, p: string, b?: unknown, t?: string) =>
    handleApiRequest(
      new Request(`https://api.wakebase.test${p}`, {
        method: m,
        headers: {
          ...(t ? { authorization: `Bearer ${t}` } : {}),
          ...(b !== undefined ? { 'content-type': 'application/json' } : {})
        },
        body: b !== undefined ? JSON.stringify(b) : null
      }),
      env
    )

  await call('POST', '/v1/auth/register', { email: 'val@example.com', password: 'Password123!' })
  const { token: ownerToken } = (await (
    await call('POST', '/v1/auth/login', { email: 'val@example.com', password: 'Password123!' })
  ).json()) as { token: string }
  const { invite_code } = (await (
    await call('POST', '/v1/pairing/invites', { project_name: 'val-app' }, ownerToken)
  ).json()) as { invite_code: string }
  const { project_id, project_token } = (await (
    await call('POST', '/v1/pair', { invite_code, initial_probe_ok: true })
  ).json()) as { project_id: string; project_token: string }

  await upsertNotificationPreferences(
    db,
    project_id,
    env.MASTER_KEY_HEX,
    {
      email_enabled: true,
      email_target: 'alerts@example.com',
      discord_enabled: false,
      cooldown_s: 60,
      failure_threshold: 1,
      notify_on_recovery: true
    },
    now
  )

  return {
    db,
    env,
    email,
    project_id,
    project_token,
    ownerToken,
    call,
    getNow: () => now,
    advance: (s: number) => {
      now += s
    }
  }
}

test('TEST A-G: full intelligent heartbeat validation scenarios', async t => {
  const h = await createHarness()
  t.after(() => h.db.close())

  const cronEnv = {
    WAKEBASE_URL: 'https://example.supabase.co',
    WAKEBASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    CRON_SECRET: 's'.repeat(40),
    WAKEBASE_CLOUD_URL: 'https://api.wakebase.test',
    WAKEBASE_PROJECT_TOKEN: h.project_token
  }

  // TEST A: Active application -> heartbeat skipped, zero probe reads
  h.advance(86400)
  assert.equal((await h.call('POST', '/v1/activity', undefined, h.project_token)).status, 204)
  let supabaseReads = 0
  const routeFetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.startsWith('https://api.wakebase.test')) {
      const req = new Request(u, init)
      return handleApiRequest(req, h.env)
    }
    supabaseReads += 1
    return Response.json([{ id: 1 }])
  }
  const resA = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    routeFetch
  )
  assert.equal(resA.status, 200)
  assert.deepEqual(await resA.json(), { result: 'skipped', reason: 'active_app' })
  assert.equal(supabaseReads, 0)

  // TEST B: Inactive application (120h) -> exactly one successful heartbeat
  h.advance(120 * 3600)
  const resB = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    routeFetch
  )
  assert.equal(resB.status, 200)
  assert.deepEqual(await resB.json(), { result: 'ok' })
  assert.equal(supabaseReads, 1)

  // TEST C: Activity resumes -> inactivity timer recalculated
  h.advance(3600)
  const actTime = h.getNow()
  assert.equal((await h.call('POST', '/v1/activity', undefined, h.project_token)).status, 204)
  const snapC = (await (await h.call('GET', '/v1/status', undefined, h.project_token)).json()) as {
    last_app: number
    next_eligible_at: number
  }
  assert.equal(snapC.last_app, actTime)
  assert.equal(snapC.next_eligible_at, actTime + 432000)

  // TEST D: Concurrent heartbeat requests -> only 1 lease holder executes probe
  h.advance(120 * 3600)
  const beforeConcReads = supabaseReads
  const conc = await Promise.all(
    Array.from({ length: 10 }, () =>
      handleProbeRoute(
        new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
        cronEnv,
        routeFetch
      )
    )
  )
  assert.equal(supabaseReads - beforeConcReads, 1)
  assert.equal(conc.filter(r => r.status === 200).length, 10)

  // TEST E: WakeBase Cloud unavailable -> customer app remains functional
  resetActivitySuppressionForTests()
  const wrapped = wrapSupabaseClient(
    {
      from(_table: string) {
        return {
          select() {
            return Promise.resolve({ data: [{ id: 99 }], error: null })
          }
        }
      }
    },
    {
      cloudUrl: 'https://api.wakebase.test',
      projectToken: h.project_token,
      fetcher: async () => {
        throw new Error('Cloud unreachable')
      }
    }
  )
  assert.deepEqual(await wrapped.from('items').select(), { data: [{ id: 99 }], error: null })

  // TEST F: Database unavailable -> controlled failure & recovery
  h.advance(120 * 3600 + 5)
  const failFetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.startsWith('https://api.wakebase.test')) return handleApiRequest(new Request(u, init), h.env)
    return Response.json([], { status: 503 })
  }
  const resF = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    failFetch
  )
  assert.equal(resF.status, 503)
  assert.equal(h.email.sent.at(-1)?.event_type, 'failure')

  // TEST G: Successful heartbeat -> last_probe updates without changing last_app
  h.advance(120 * 3600 + 5)
  const beforeSnap = (await (await h.call('GET', '/v1/status', undefined, h.project_token)).json()) as {
    last_app: number
    last_probe: number
  }
  const resG = await handleProbeRoute(
    new Request('https://app.test/api/wakebase', { headers: { authorization: 'Bearer ' + cronEnv.CRON_SECRET } }),
    cronEnv,
    routeFetch
  )
  assert.equal(resG.status, 200)
  const afterSnap = (await (await h.call('GET', '/v1/status', undefined, h.project_token)).json()) as {
    last_app: number
    last_probe: number
  }
  assert.equal(afterSnap.last_app, beforeSnap.last_app)
  assert.ok(afterSnap.last_probe > beforeSnap.last_probe)
  assert.equal(h.email.sent.at(-1)?.event_type, 'recovery')
})
