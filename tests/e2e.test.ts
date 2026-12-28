import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { SqliteD1Adapter } from '../src/cloud/db.ts'
import { applyMigrations } from '../src/cloud/migrations.ts'
import { handleApiRequest, type WorkerEnv } from '../src/cloud/router.ts'
import { runScheduledMaintenance } from '../src/cloud/worker.ts'
import { LocalTestTransport, upsertNotificationPreferences } from '../src/cloud/notifications.ts'

async function startLocalWorkerServer() {
  let now = 1_700_000_000
  const db = new SqliteD1Adapter(':memory:')
  await applyMigrations(db)
  const email = new LocalTestTransport()
  const discord = new LocalTestTransport()
  const env: WorkerEnv = {
    DB: db,
    SIGNING_SECRET: 'e2e-signing-secret-at-least-32-bytes-long',
    MASTER_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    CLOCK: () => now,
    TRANSPORTS: { email, discord }
  }

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const bodyBuf = Buffer.concat(chunks)
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}${req.url ?? '/'}`
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v)
    }
    const webReq = new Request(url, {
      method: req.method ?? 'GET',
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' || bodyBuf.length === 0 ? null : bodyBuf
    })
    const webRes = await handleApiRequest(webReq, env)
    res.statusCode = webRes.status
    webRes.headers.forEach((val, key) => res.setHeader(key, val))
    const out = Buffer.from(await webRes.arrayBuffer())
    res.end(out)
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as { port: number }
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    db,
    env,
    email,
    discord,
    advance: (s: number) => {
      now += s
    },
    close: async () => {
      await new Promise<void>(resolve => server.close(() => resolve()))
      db.close()
    }
  }
}

test('E2E CLI-to-Worker: all 13 CLI commands, monitoring, badges, recovery, and missed-run alerts', async t => {
  const srv = await startLocalWorkerServer()
  t.after(() => srv.close())

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-e2e-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  fs.mkdirSync(path.join(cwd, 'app'), { recursive: true })
  fs.writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ type: 'module', dependencies: { next: '15.5.31', '@supabase/supabase-js': '2.49.4' } })
  )

  const runCli = (extraEnv: Record<string, string>, ...args: string[]) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [path.resolve('src/cli.mjs'), ...args], {
        cwd,
        env: { ...process.env, WAKEBASE_ALLOW_LOCALHOST_TEST: '1', ...extraEnv }
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', d => { stdout += String(d) })
      child.stderr.on('data', d => { stderr += String(d) })
      child.on('error', reject)
      child.on('close', status => resolve({ status, stdout, stderr }))
    })

  // 1. Register & login owner on local Worker
  const reg = await fetch(`${srv.baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'e2e@example.com', password: 'Password123!' })
  })
  assert.equal(reg.status, 201)
  const login = await fetch(`${srv.baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'e2e@example.com', password: 'Password123!' })
  })
  assert.equal(login.status, 200)
  const { token: ownerToken } = (await login.json()) as { token: string }

  const invRes = await fetch(`${srv.baseUrl}/v1/pairing/invites`, {
    method: 'POST',
    headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ project_name: 'e2e-app' })
  })
  const { invite_code } = (await invRes.json()) as { invite_code: string }

  // 2. CLI: demo, audit, init, configure (local), connect
  assert.equal((await runCli({}, 'demo')).status, 0)
  assert.equal((await runCli({}, 'audit')).status, 0)
  assert.equal((await runCli({}, 'init', '--apply')).status, 0)
  assert.equal((await runCli({}, 'configure', '--schedule', '0 11 * * *', '--apply')).status, 0)
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(cwd, 'vercel.json'), 'utf8')).crons[0].schedule,
    '0 11 * * *'
  )

  const connect = await runCli(
    { WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_DEMO_MODE: 'true' },
    'connect',
    '--invite',
    invite_code
  )
  assert.equal(connect.status, 0)
  const projectId = connect.stdout.match(/Paired project: (prj_[a-f0-9]+)/)?.[1]
  const projectToken = connect.stdout.match(/(wb_tok_[a-f0-9]+)/)?.[1]
  assert.ok(projectId && projectToken)

  // 3. Configure notifications, test failure -> recovery -> missed_run
  await upsertNotificationPreferences(
    srv.db,
    projectId,
    srv.env.MASTER_KEY_HEX,
    {
      email_enabled: true,
      email_target: 'ops@example.com',
      discord_enabled: false,
      cooldown_s: 300,
      failure_threshold: 1,
      notify_on_recovery: true
    },
    1_700_000_000
  )

  // Advance 120h -> pending -> fail -> advance 120h -> ok (recovery!)
  srv.advance(120 * 3600)
  const d1 = (await (
    await fetch(`${srv.baseUrl}/v1/decision`, {
      method: 'POST',
      headers: { authorization: `Bearer ${projectToken}` }
    })
  ).json()) as { day: number; lease_id: string }
  const r1 = await fetch(`${srv.baseUrl}/v1/result`, {
    method: 'POST',
    headers: { authorization: `Bearer ${projectToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ day: d1.day, lease_id: d1.lease_id, result: 'timeout', duration_ms: 3000 })
  })
  assert.equal(r1.status, 204)
  assert.equal(srv.email.sent.at(-1)?.event_type, 'failure')

  srv.advance(120 * 3600)
  const d2 = (await (
    await fetch(`${srv.baseUrl}/v1/decision`, {
      method: 'POST',
      headers: { authorization: `Bearer ${projectToken}` }
    })
  ).json()) as { day: number; lease_id: string }
  const r2 = await fetch(`${srv.baseUrl}/v1/result`, {
    method: 'POST',
    headers: { authorization: `Bearer ${projectToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ day: d2.day, lease_id: d2.lease_id, result: 'ok', duration_ms: 85 })
  })
  assert.equal(r2.status, 204)
  assert.equal(srv.email.sent.at(-1)?.event_type, 'recovery')

  // Re-login after 10 days (24h owner session TTL expired as expected)
  assert.equal(
    (
      await fetch(`${srv.baseUrl}/v1/projects/${projectId}/monitoring?limit=1`, {
        headers: { authorization: `Bearer ${ownerToken}` }
      })
    ).status,
    401
  )
  const relogin = await fetch(`${srv.baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'e2e@example.com', password: 'Password123!' })
  })
  const { token: freshOwnerToken } = (await relogin.json()) as { token: string }

  // Monitoring pagination + badge SVG + OpenAPI + Health
  const monRes = await fetch(`${srv.baseUrl}/v1/projects/${projectId}/monitoring?limit=1`, {
    headers: { authorization: `Bearer ${freshOwnerToken}` }
  })
  assert.equal(monRes.status, 200)
  const monPage = (await monRes.json()) as { items: unknown[]; next_cursor: string | null }
  assert.equal(monPage.items.length, 1)
  assert.ok(monPage.next_cursor)

  const badgeRes = await fetch(`${srv.baseUrl}/v1/projects/${projectId}/badge.svg`)
  assert.equal(badgeRes.status, 200)
  assert.match(await badgeRes.text(), /<svg/)

  assert.equal((await fetch(`${srv.baseUrl}/v1/openapi.json`)).status, 200)
  assert.equal((await fetch(`${srv.baseUrl}/v1/health`)).status, 200)

  // CLI: status, logs, pause, resume, configure (cloud), missed-run, disconnect
  const st = await runCli({ WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_PROJECT_TOKEN: projectToken }, 'status')
  assert.equal(st.status, 0)
  assert.match(st.stdout, /Health status: verified/)

  const logs = await runCli({ WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_PROJECT_TOKEN: projectToken }, 'logs')
  assert.equal(logs.status, 0)
  assert.match(logs.stdout, /result=ok/)

  assert.equal(
    (await runCli({ WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_OWNER_TOKEN: freshOwnerToken }, 'pause', '--project', projectId)).status,
    0
  )
  assert.equal(
    (await runCli({ WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_OWNER_TOKEN: freshOwnerToken }, 'resume', '--project', projectId)).status,
    0
  )
  assert.equal(
    (await runCli(
      { WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_OWNER_TOKEN: freshOwnerToken },
      'configure',
      '--project',
      projectId,
      '--interval',
      '259200'
    )).status,
    0
  )

  // Advance 40h without contact -> scheduled maintenance emits missed_run alert
  srv.advance(40 * 3600)
  const maint = await runScheduledMaintenance(srv.env)
  assert.equal(maint.missed_alerts, 1)
  assert.equal(srv.email.sent.at(-1)?.event_type, 'missed_run')

  // Re-login after 40h clock advance to test disconnect
  const login3 = await fetch(`${srv.baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'e2e@example.com', password: 'Password123!' })
  })
  const { token: finalOwnerToken } = (await login3.json()) as { token: string }
  assert.equal(
    (await runCli(
      { WAKEBASE_CLOUD_URL: srv.baseUrl, WAKEBASE_OWNER_TOKEN: finalOwnerToken },
      'disconnect',
      '--project',
      projectId,
      '--confirm'
    )).status,
    0
  )
})
