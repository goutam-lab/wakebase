import { timingSafeEqual } from 'node:crypto'

function authorized(header, secret) {
  if (!secret || secret.length < 32 || !header) return false
  const a = Buffer.from(header)
  const b = Buffer.from('Bearer ' + secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

function clamp(n, min, max, fallback) {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

async function probe(env, send = fetch, options = {}) {
  if (env.WAKEBASE_DEMO_MODE === 'true') return 'ok'
  const base = env.WAKEBASE_URL
  const key = env.WAKEBASE_PUBLISHABLE_KEY
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base || '') ||
      !key?.startsWith('sb_publishable_')) return 'configuration'
  const timeoutMs = clamp(Number(env.WAKEBASE_TIMEOUT_MS ?? options.timeoutMs), 500, 5000, 3000)
  const maxAttempts = clamp(Number(env.WAKEBASE_MAX_ATTEMPTS ?? options.maxAttempts), 1, 4, 2)
  const baseDelayMs = clamp(Number(options.baseDelayMs), 10, 1000, 100)
  const maxDelayMs = clamp(Number(options.maxDelayMs), 50, 4000, 1000)
  const budgetMs = clamp(Number(options.budgetMs), 1000, 8000, 8000)
  const started = Date.now()
  const url = base + '/rest/v1/wakebase_probe?id=eq.1&select=id&limit=1'

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let code
    try {
      const r = await send(url, {
        headers: { apikey: key }, redirect: 'manual', cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs)
      })
      if (r.status === 200) {
        const rows = await r.json()
        return Array.isArray(rows) && rows.length === 1 && rows[0]?.id === 1 ? 'ok' : 'unexpected'
      }
      if (r.status === 401 || r.status === 403) return 'denied'
      if (r.status === 429) return 'rate_limited'
      if (r.status < 500) return 'unexpected'
      code = 'upstream'
    } catch (e) {
      if (e instanceof SyntaxError) return 'unexpected'
      code = e?.name === 'TimeoutError' ? 'timeout' : 'network'
    }
    if (attempt + 1 >= maxAttempts) return code
    const delay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt)) + Math.random() * 150
    if (Date.now() - started + delay >= budgetMs) return code
    await new Promise(resolve => setTimeout(resolve, delay))
  }
}

async function handle(request, env, send = fetch) {
  const reply = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  if (!authorized(request.headers.get('authorization'), env.CRON_SECRET)) return reply(401, { result: 'unauthorized' })
  if (env.WAKEBASE_DEMO_MODE === 'true') return reply(200, { result: 'ok', mode: 'demo' })

  const cloudUrl = env.WAKEBASE_CLOUD_URL?.replace(/\/$/, '')
  const projectToken = env.WAKEBASE_PROJECT_TOKEN
  if (cloudUrl && projectToken) {
    if (!/^https:\/\//.test(cloudUrl)) return reply(503, { result: 'configuration' })
    let decision
    try {
      const dr = await send(cloudUrl + '/v1/decision', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + projectToken },
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(2500)
      })
      if (dr.status !== 200) return reply(503, { result: 'unknown' })
      decision = await dr.json()
    } catch {
      return reply(503, { result: 'unknown' })
    }
    if (decision?.status === 'skip' || decision?.status === 'duplicate') {
      return reply(200, { result: 'skipped', reason: decision.reason || decision.status })
    }
    if (decision?.status !== 'pending' || !decision?.lease_id || typeof decision?.day !== 'number') {
      return reply(503, { result: 'unknown' })
    }
    const t0 = Date.now()
    const result = await probe(env, send)
    const duration_ms = Math.min(8000, Math.max(0, Date.now() - t0))
    try {
      await send(cloudUrl + '/v1/result', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + projectToken, 'content-type': 'application/json' },
        body: JSON.stringify({ day: decision.day, lease_id: decision.lease_id, result, duration_ms }),
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(2000)
      })
    } catch {}
    return reply(result === 'ok' ? 200 : 503, { result })
  }

  const result = await probe(env, send)
  return reply(result === 'ok' ? 200 : 503, { result })
}

export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(request){return handle(request,process.env)}
