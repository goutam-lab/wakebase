import type { D1Database } from './db.ts'
import type {
  Clock,
  ExecutionDecision,
  ExecutionSource,
  HealthStatus,
  ProbeResult,
  ProjectRow
} from '../shared/types.ts'
import { randomHex } from '../shared/crypto.ts'
import {
  readBoundedJson,
  requireEmptyBody,
  VALID_PROBE_RESULTS,
  validateEmail,
  validateIntervalSeconds,
  validateSafeHttpsUrl,
  ValidationError
} from '../shared/validation.ts'
import {
  authenticateOwner,
  authenticateProjectToken,
  completePairing,
  createPairingInvite,
  registerOwner,
  requireProjectOwner,
  revokeProjectToken,
  rotateProjectToken,
  verifyOwnerToken
} from './auth.ts'
import {
  cleanupExpiredRuns,
  decideHeartbeat,
  finishHeartbeat,
  getProjectStatus,
  recordActivity
} from './heartbeat.ts'
import {
  completeSchedulerExecution,
  getOwnerDashboardStats,
  listFailureAndRecoveryHistory,
  listMaintenanceExecutions,
  listMonitoringChecks,
  listSchedulerExecutions,
  recordMonitoringCheck,
  recordSchedulerExecution,
  renderHealthBadgeSvg
} from './monitoring.ts'
import {
  dispatchNotification,
  LocalTestTransport,
  type NotificationTransport,
  upsertNotificationPreferences
} from './notifications.ts'
import { buildOpenApiSpec } from './openapi.ts'

export interface WorkerEnv {
  DB: D1Database
  SIGNING_SECRET: string
  MASTER_KEY_HEX: string
  RATE_LIMIT_PER_MIN?: number
  CLOCK?: Clock
  TRANSPORTS?: { email: NotificationTransport; discord: NotificationTransport }
}

class InMemoryRateLimiter {
  private readonly buckets = new Map<string, { window: number; count: number }>()

  allow(key: string, now: number, maxPerMin: number): boolean {
    const window = Math.floor(now / 60)
    const entry = this.buckets.get(key)
    if (!entry || entry.window !== window) {
      if (this.buckets.size > 5000) this.buckets.clear()
      this.buckets.set(key, { window, count: 1 })
      return true
    }
    if (entry.count >= maxPerMin) return false
    entry.count += 1
    return true
  }
}

const limiter = new InMemoryRateLimiter()

function jsonReply(
  body: unknown,
  status: number,
  requestId: string,
  extraHeaders: Record<string, string> = {}
): Response {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId,
      ...extraHeaders
    }
  })
}

async function recordAudit(
  db: D1Database,
  projectId: string | null,
  actorId: string | null,
  action: string,
  outcome: 'ok' | 'denied' | 'error',
  meta: Record<string, unknown>,
  now: number
): Promise<void> {
  try {
    await db
      .prepare(
        'INSERT INTO audit_events (id, project_id, actor_id, action, outcome, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .bind('aud_' + randomHex(10), projectId, actorId, action, outcome, JSON.stringify(meta), now)
      .run()
  } catch {}
}

export async function handleApiRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const requestId = 'req_' + randomHex(8)
  const now = env.CLOCK ? env.CLOCK() : Math.floor(Date.now() / 1000)
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const method = request.method.toUpperCase()
  const maxPerMin = env.RATE_LIMIT_PER_MIN ?? 120
  const clientKey = request.headers.get('cf-connecting-ip') ?? 'local'

  if (!limiter.allow(`${clientKey}:${path}`, now, maxPerMin)) {
    return jsonReply(
      { error: { code: 'rate_limited', message: 'Too many requests', request_id: requestId } },
      429,
      requestId
    )
  }

  try {
    if (method === 'GET' && path === '/v1/health') {
      return jsonReply({ ok: true, time: now }, 200, requestId)
    }
    if (method === 'GET' && path === '/v1/openapi.json') {
      return jsonReply(buildOpenApiSpec(url.origin), 200, requestId)
    }

    // Owner auth endpoints
    if (method === 'POST' && path === '/v1/auth/register') {
      const body = await readBoundedJson<{ email: unknown; password: unknown }>(request, 1024, [
        'email',
        'password'
      ])
      const email = validateEmail(body.email)
      if (typeof body.password !== 'string') {
        throw new ValidationError('Password must be a string', 'invalid_password', 400)
      }
      const user = await registerOwner(env.DB, email, body.password, now)
      await recordAudit(env.DB, null, user.user_id, 'owner.register', 'ok', {}, now)
      return jsonReply(user, 201, requestId)
    }

    if (method === 'POST' && path === '/v1/auth/login') {
      const body = await readBoundedJson<{ email: unknown; password: unknown }>(request, 1024, [
        'email',
        'password'
      ])
      const email = validateEmail(body.email)
      if (typeof body.password !== 'string') {
        throw new ValidationError('Password must be a string', 'invalid_password', 400)
      }
      const session = await authenticateOwner(env.DB, email, body.password, env.SIGNING_SECRET, now)
      return jsonReply(session, 200, requestId)
    }

    // Pairing completion (one-time invite)
    if (method === 'POST' && path === '/v1/pair') {
      const body = await readBoundedJson<{
        invite_code: unknown
        initial_probe_ok: unknown
        supabase_url?: unknown
      }>(request, 1024, ['invite_code', 'initial_probe_ok', 'supabase_url'])
      if (typeof body.invite_code !== 'string' || !body.invite_code.startsWith('wb_pair_')) {
        throw new ValidationError('Invalid invite_code', 'invalid_invite', 400)
      }
      let supabaseHost: string | null = null
      if (typeof body.supabase_url === 'string' && body.supabase_url.length > 0) {
        supabaseHost = validateSafeHttpsUrl(body.supabase_url, /^[a-z0-9]+\.supabase\.co$/).hostname
      }
      const paired = await completePairing(
        env.DB,
        body.invite_code,
        body.initial_probe_ok === true,
        supabaseHost,
        now
      )
      await recordAudit(env.DB, paired.project_id, null, 'project.pair', 'ok', {}, now)
      return jsonReply(paired, 201, requestId)
    }

    // Project-runtime-token endpoints
    if (method === 'POST' && path === '/v1/activity') {
      await requireEmptyBody(request)
      const project = await authenticateProjectToken(
        env.DB,
        request.headers.get('authorization'),
        now
      )
      await recordActivity(env.DB, project.id, now)
      return new Response(null, { status: 204, headers: { 'X-Request-Id': requestId } })
    }

    if (method === 'POST' && path === '/v1/decision') {
      await requireEmptyBody(request)
      const project = await authenticateProjectToken(
        env.DB,
        request.headers.get('authorization'),
        now
      )
      const rawSource = request.headers.get('x-wakebase-source')
      const userAgent = request.headers.get('user-agent') || ''
      const source: ExecutionSource =
        /^vercel-cron\//i.test(userAgent)
          ? 'vercel_cron'
          : rawSource === 'demo'
            ? 'demo'
            : rawSource === 'manual_cli'
              ? 'manual_cli'
              : 'worker_api'
      const t0 = Date.now()
      const decision = await decideHeartbeat(env.DB, project, now)
      await recordSchedulerExecution(env.DB, {
        projectId: project.id,
        executedAt: now,
        source,
        decision: decision.status === 'skip' ? 'skipped' : decision.status,
        skipReason: decision.status === 'pending' ? null : decision.reason,
        durationMs: Math.max(0, Date.now() - t0),
        leaseId: decision.status === 'pending' ? decision.lease_id : null
      })
      return jsonReply(decision, 200, requestId)
    }

    if (method === 'POST' && path === '/v1/result') {
      const body = await readBoundedJson<{
        day: unknown
        lease_id: unknown
        result: unknown
        duration_ms: unknown
      }>(request, 1024, ['day', 'lease_id', 'result', 'duration_ms'])

      if (
        typeof body.day !== 'number' ||
        !Number.isInteger(body.day) ||
        typeof body.lease_id !== 'string' ||
        typeof body.result !== 'string' ||
        !VALID_PROBE_RESULTS.has(body.result as ProbeResult) ||
        typeof body.duration_ms !== 'number'
      ) {
        throw new ValidationError('Invalid result payload', 'invalid_result', 400)
      }

      const project = await authenticateProjectToken(
        env.DB,
        request.headers.get('authorization'),
        now
      )
      const accepted = await finishHeartbeat(
        env.DB,
        project.id,
        body.day,
        body.lease_id,
        body.result as ProbeResult,
        body.duration_ms,
        now
      )
      if (!accepted) {
        return jsonReply(
          { error: { code: 'lease_conflict', message: 'Stale or duplicate lease', request_id: requestId } },
          409,
          requestId
        )
      }
      const health: HealthStatus = body.result === 'ok' ? 'verified' : 'failed'
      await completeSchedulerExecution(
        env.DB,
        project.id,
        body.lease_id,
        body.result,
        body.duration_ms
      )
      await recordMonitoringCheck(
        env.DB,
        project.id,
        health,
        body.result,
        Math.round(body.duration_ms),
        'cron',
        now
      )
      const transports = env.TRANSPORTS ?? {
        email: new LocalTestTransport(),
        discord: new LocalTestTransport()
      }
      if (body.result !== 'ok') {
        await dispatchNotification(
          env.DB,
          project.id,
          env.MASTER_KEY_HEX,
          'failure',
          `Probe failed with outcome: ${body.result}`,
          now,
          transports
        )
      } else {
        const prev = await env.DB.prepare(
          `SELECT result FROM runs
           WHERE project_id = ? AND day < ? AND result NOT IN ('skipped', 'pending')
           ORDER BY day DESC LIMIT 1`
        )
          .bind(project.id, body.day)
          .first<{ result: string }>()
        if (prev && prev.result !== 'ok') {
          await dispatchNotification(
            env.DB,
            project.id,
            env.MASTER_KEY_HEX,
            'recovery',
            'Probe recovered and returned ok',
            now,
            transports
          )
        }
      }
      return new Response(null, { status: 204, headers: { 'X-Request-Id': requestId } })
    }

    if (method === 'GET' && path === '/v1/status') {
      const project = await authenticateProjectToken(
        env.DB,
        request.headers.get('authorization'),
        now
      )
      const cfg = await env.DB.prepare('SELECT name, demo_mode FROM project_configs WHERE project_id = ?')
        .bind(project.id)
        .first<{ name: string; demo_mode: number }>()
      const snapshot = await getProjectStatus(
        env.DB,
        project,
        cfg?.name ?? project.id,
        cfg?.demo_mode === 1,
        now
      )
      return jsonReply(snapshot, 200, requestId)
    }

    // Public/badge endpoint (returns only health status SVG, no secrets or PII)
    const badgeMatch = path.match(/^\/v1\/projects\/([a-z0-9_]+)\/badge\.svg$/)
    if (method === 'GET' && badgeMatch) {
      const projectId = badgeMatch[1]!
      const row = await env.DB.prepare(
        `SELECT p.id, p.token_digest, p.enrolled, p.interval_s, p.last_app, p.last_probe, p.last_contact, p.enabled, pc.name, pc.demo_mode
         FROM projects p JOIN project_configs pc ON pc.project_id = p.id WHERE p.id = ?`
      )
        .bind(projectId)
        .first<ProjectRow & { name: string; demo_mode: number }>()
      if (!row) {
        return new Response(renderHealthBadgeSvg('wakebase', 'unknown'), {
          status: 404,
          headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' }
        })
      }
      const snap = await getProjectStatus(env.DB, row, row.name, row.demo_mode === 1, now)
      return new Response(renderHealthBadgeSvg(row.name, snap.health_status), {
        status: 200,
        headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'max-age=60' }
      })
    }

    // Owner-authenticated endpoints
    const session = await verifyOwnerToken(
      request.headers.get('authorization'),
      env.SIGNING_SECRET,
      now
    )

    if (method === 'POST' && path === '/v1/pairing/invites') {
      const body = await readBoundedJson<{ project_name: unknown; interval_s?: unknown }>(
        request,
        1024,
        ['project_name', 'interval_s']
      )
      if (typeof body.project_name !== 'string' || body.project_name.trim().length < 2) {
        throw new ValidationError('project_name is required', 'invalid_name', 400)
      }
      const intervalS =
        body.interval_s === undefined ? 432000 : validateIntervalSeconds(body.interval_s)
      const invite = await createPairingInvite(
        env.DB,
        session.user_id,
        body.project_name.trim().slice(0, 64),
        intervalS,
        now
      )
      return jsonReply(invite, 201, requestId)
    }

    if (method === 'GET' && (path === '/v1/stats' || path === '/v1/projects')) {
      const limit = Number(url.searchParams.get('limit') ?? '50')
      const summary = await getOwnerDashboardStats(env.DB, session.user_id, now, limit)
      return jsonReply(summary, 200, requestId)
    }

    if (method === 'POST' && path === '/v1/maintenance/cleanup') {
      const deleted = await cleanupExpiredRuns(env.DB, now, 200)
      return jsonReply({ deleted_runs: deleted }, 200, requestId)
    }

    if (method === 'GET' && path === '/v1/maintenance') {
      const limit = Number(url.searchParams.get('limit') ?? '20')
      const cursorRaw = url.searchParams.get('cursor')
      const page = await listMaintenanceExecutions(
        env.DB,
        limit,
        cursorRaw ? Number(cursorRaw) : undefined
      )
      return jsonReply(page, 200, requestId)
    }

    const projMatch = path.match(/^\/v1\/projects\/([a-z0-9_]+)(?:\/(.+))?$/)
    if (projMatch) {
      const projectId = projMatch[1]!
      const sub = projMatch[2] ?? ''
      await requireProjectOwner(env.DB, projectId, session.user_id)

      if (method === 'GET' && sub === '') {
        const row = await env.DB.prepare(
          `SELECT p.id, p.token_digest, p.enrolled, p.interval_s, p.last_app, p.last_probe, p.last_contact, p.enabled, pc.name, pc.demo_mode
           FROM projects p JOIN project_configs pc ON pc.project_id = p.id WHERE p.id = ?`
        )
          .bind(projectId)
          .first<ProjectRow & { name: string; demo_mode: number }>()
        if (!row) throw new ValidationError('Not found', 'not_found', 404)
        return jsonReply(await getProjectStatus(env.DB, row, row.name, row.demo_mode === 1, now), 200, requestId)
      }

      if (method === 'PATCH' && sub === 'settings') {
        const body = await readBoundedJson<{
          interval_s?: unknown
          enabled?: unknown
          name?: unknown
          demo_mode?: unknown
          log_retention_days?: unknown
          retry_max_attempts?: unknown
          timeout_ms?: unknown
        }>(request, 1024, [
          'interval_s',
          'enabled',
          'name',
          'demo_mode',
          'log_retention_days',
          'retry_max_attempts',
          'timeout_ms'
        ])
        if (body.interval_s !== undefined) {
          const interval = validateIntervalSeconds(body.interval_s)
          await env.DB.prepare('UPDATE projects SET interval_s = ? WHERE id = ?')
            .bind(interval, projectId)
            .run()
        }
        if (body.enabled !== undefined) {
          if (typeof body.enabled !== 'boolean') {
            throw new ValidationError('enabled must be boolean', 'invalid_enabled', 400)
          }
          await env.DB.prepare('UPDATE projects SET enabled = ? WHERE id = ?')
            .bind(body.enabled ? 1 : 0, projectId)
            .run()
        }
        if (body.name !== undefined && typeof body.name === 'string') {
          await env.DB.prepare('UPDATE project_configs SET name = ?, updated_at = ? WHERE project_id = ?')
            .bind(body.name.trim().slice(0, 64), now, projectId)
            .run()
        }
        if (body.demo_mode !== undefined && typeof body.demo_mode === 'boolean') {
          await env.DB.prepare('UPDATE project_configs SET demo_mode = ?, updated_at = ? WHERE project_id = ?')
            .bind(body.demo_mode ? 1 : 0, now, projectId)
            .run()
        }
        if (body.log_retention_days !== undefined) {
          if (
            typeof body.log_retention_days !== 'number' ||
            !Number.isInteger(body.log_retention_days) ||
            body.log_retention_days < 7 ||
            body.log_retention_days > 90
          ) {
            throw new ValidationError('log_retention_days must be 7..90', 'invalid_retention', 400)
          }
          await env.DB.prepare(
            'UPDATE project_configs SET log_retention_days = ?, updated_at = ? WHERE project_id = ?'
          )
            .bind(body.log_retention_days, now, projectId)
            .run()
        }
        await recordAudit(env.DB, projectId, session.user_id, 'project.settings.update', 'ok', {}, now)
        return jsonReply({ updated: true }, 200, requestId)
      }

      if (method === 'POST' && sub === 'tokens') {
        const body = await readBoundedJson<{ label?: unknown; revoke_existing?: unknown }>(
          request,
          1024,
          ['label', 'revoke_existing']
        )
        const label = typeof body.label === 'string' ? body.label.slice(0, 40) : 'rotated'
        const rotated = await rotateProjectToken(
          env.DB,
          projectId,
          label,
          body.revoke_existing === true,
          now
        )
        await recordAudit(env.DB, projectId, session.user_id, 'token.rotate', 'ok', { token_id: rotated.token_id }, now)
        return jsonReply(rotated, 201, requestId)
      }

      const tokenDel = sub.match(/^tokens\/([a-z0-9_]+)$/)
      if (method === 'DELETE' && tokenDel) {
        const ok = await revokeProjectToken(env.DB, projectId, tokenDel[1]!, now)
        if (!ok) throw new ValidationError('Token not found', 'not_found', 404)
        await recordAudit(env.DB, projectId, session.user_id, 'token.revoke', 'ok', { token_id: tokenDel[1] }, now)
        return new Response(null, { status: 204, headers: { 'X-Request-Id': requestId } })
      }

      if (method === 'GET' && sub === 'monitoring') {
        const limit = Number(url.searchParams.get('limit') ?? '20')
        const cursorRaw = url.searchParams.get('cursor')
        const statusParam = url.searchParams.get('status') as HealthStatus | null
        const page = await listMonitoringChecks(
          env.DB,
          projectId,
          limit,
          cursorRaw ? Number(cursorRaw) : undefined,
          statusParam ?? undefined
        )
        return jsonReply(page, 200, requestId)
      }

      if (method === 'GET' && sub === 'executions') {
        const limit = Number(url.searchParams.get('limit') ?? '20')
        const cursorRaw = url.searchParams.get('cursor')
        const decisionParam = url.searchParams.get('decision') as ExecutionDecision | null
        const sourceParam = url.searchParams.get('source') as ExecutionSource | null
        const page = await listSchedulerExecutions(
          env.DB,
          projectId,
          limit,
          cursorRaw ? Number(cursorRaw) : undefined,
          {
            ...(decisionParam ? { decision: decisionParam } : {}),
            ...(sourceParam ? { source: sourceParam } : {})
          }
        )
        return jsonReply(page, 200, requestId)
      }

      if (method === 'GET' && sub === 'recoveries') {
        const limit = Number(url.searchParams.get('limit') ?? '20')
        const cursorRaw = url.searchParams.get('cursor')
        const page = await listFailureAndRecoveryHistory(
          env.DB,
          projectId,
          limit,
          cursorRaw ? Number(cursorRaw) : undefined
        )
        return jsonReply(page, 200, requestId)
      }

      if (method === 'GET' && sub === 'notifications') {
        const pref = await env.DB.prepare(
          'SELECT email_enabled, discord_enabled, cooldown_s, failure_threshold, notify_on_recovery, updated_at FROM notification_preferences WHERE project_id = ?'
        )
          .bind(projectId)
          .first()
        const deliveries = await env.DB.prepare(
          'SELECT id, channel, event_type, status, attempts, created_at, sent_at FROM notification_deliveries WHERE project_id = ? ORDER BY created_at DESC LIMIT 20'
        )
          .bind(projectId)
          .all()
        return jsonReply({ preferences: pref, deliveries: deliveries.results }, 200, requestId)
      }

      if (method === 'PUT' && sub === 'notifications') {
        const body = await readBoundedJson<{
          email_enabled: unknown
          email_target?: unknown
          discord_enabled: unknown
          discord_webhook?: unknown
          cooldown_s?: unknown
          failure_threshold?: unknown
          notify_on_recovery?: unknown
        }>(request, 2048, [
          'email_enabled',
          'email_target',
          'discord_enabled',
          'discord_webhook',
          'cooldown_s',
          'failure_threshold',
          'notify_on_recovery'
        ])
        await upsertNotificationPreferences(
          env.DB,
          projectId,
          env.MASTER_KEY_HEX,
          {
            email_enabled: body.email_enabled === true,
            email_target: typeof body.email_target === 'string' ? body.email_target : null,
            discord_enabled: body.discord_enabled === true,
            discord_webhook: typeof body.discord_webhook === 'string' ? body.discord_webhook : null,
            cooldown_s: typeof body.cooldown_s === 'number' ? body.cooldown_s : 3600,
            failure_threshold:
              typeof body.failure_threshold === 'number' ? body.failure_threshold : 1,
            notify_on_recovery: body.notify_on_recovery !== false
          },
          now
        )
        await recordAudit(env.DB, projectId, session.user_id, 'notifications.update', 'ok', {}, now)
        return jsonReply({ updated: true }, 200, requestId)
      }

      if (method === 'GET' && sub === 'export') {
        const [proj, runs, checks, audits] = await env.DB.batch([
          env.DB.prepare('SELECT id, enrolled, interval_s, last_app, last_probe, last_contact, enabled FROM projects WHERE id = ?').bind(projectId),
          env.DB.prepare('SELECT day, started, result, duration_ms FROM runs WHERE project_id = ? ORDER BY day DESC LIMIT 14').bind(projectId),
          env.DB.prepare('SELECT id, checked_at, health_status, outcome, latency_ms, source FROM monitoring_checks WHERE project_id = ? ORDER BY checked_at DESC LIMIT 100').bind(projectId),
          env.DB.prepare('SELECT id, action, outcome, created_at FROM audit_events WHERE project_id = ? ORDER BY created_at DESC LIMIT 100').bind(projectId)
        ])
        return jsonReply(
          {
            exported_at: now,
            project: proj?.results[0] ?? null,
            runs: runs?.results ?? [],
            monitoring_checks: checks?.results ?? [],
            audit_events: audits?.results ?? []
          },
          200,
          requestId
        )
      }

      if (method === 'DELETE' && sub === '') {
        const body = await readBoundedJson<{ confirm: unknown }>(request, 512, ['confirm'])
        if (body.confirm !== true) {
          throw new ValidationError('Explicit confirm: true is required', 'confirmation_required', 400)
        }
        await env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(projectId).run()
        await recordAudit(env.DB, null, session.user_id, 'project.delete', 'ok', { project_id: projectId }, now)
        return new Response(null, { status: 204, headers: { 'X-Request-Id': requestId } })
      }
    }

    return jsonReply(
      { error: { code: 'not_found', message: 'Route not found', request_id: requestId } },
      404,
      requestId
    )
  } catch (err) {
    if (err instanceof ValidationError) {
      return jsonReply(
        { error: { code: err.code, message: err.message, request_id: requestId } },
        err.status,
        requestId
      )
    }
    return jsonReply(
      { error: { code: 'internal_error', message: 'Internal server error', request_id: requestId } },
      500,
      requestId
    )
  }
}
