import type { D1Database } from './db.ts'
import type { HealthStatus, PaginatedResponse, RunResult } from '../shared/types.ts'
import { randomHex } from '../shared/crypto.ts'
import { computeHealthStatus } from './heartbeat.ts'

export interface MonitoringCheckRecord {
  id: string
  project_id: string
  checked_at: number
  health_status: HealthStatus
  outcome: string
  latency_ms: number | null
  source: 'cron' | 'manual' | 'api_monitor' | 'demo'
}

export async function recordMonitoringCheck(
  db: D1Database,
  projectId: string,
  healthStatus: HealthStatus,
  outcome: string,
  latencyMs: number | null,
  source: 'cron' | 'manual' | 'api_monitor' | 'demo',
  now: number
): Promise<string> {
  const id = 'chk_' + randomHex(12)
  await db
    .prepare(
      'INSERT INTO monitoring_checks (id, project_id, checked_at, health_status, outcome, latency_ms, source) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(id, projectId, now, healthStatus, outcome, latencyMs, source)
    .run()
  return id
}

export async function listMonitoringChecks(
  db: D1Database,
  projectId: string,
  limit = 20,
  cursorCheckedAt?: number,
  statusFilter?: HealthStatus
): Promise<PaginatedResponse<MonitoringCheckRecord>> {
  const boundedLimit = Math.min(100, Math.max(1, limit))
  const fetchLimit = boundedLimit + 1
  const clauses = ['project_id = ?']
  const params: unknown[] = [projectId]
  if (cursorCheckedAt !== undefined) {
    clauses.push('checked_at < ?')
    params.push(cursorCheckedAt)
  }
  if (statusFilter) {
    clauses.push('health_status = ?')
    params.push(statusFilter)
  }
  params.push(fetchLimit)

  const res = await db
    .prepare(
      `SELECT id, project_id, checked_at, health_status, outcome, latency_ms, source
       FROM monitoring_checks
       WHERE ${clauses.join(' AND ')}
       ORDER BY checked_at DESC
       LIMIT ?`
    )
    .bind(...params)
    .all<MonitoringCheckRecord>()

  const hasMore = res.results.length > boundedLimit
  const items = hasMore ? res.results.slice(0, boundedLimit) : res.results
  const nextCursor = hasMore ? String(items[items.length - 1]?.checked_at ?? '') : null
  return { items, next_cursor: nextCursor }
}

export interface DashboardSummary {
  total_projects: number
  counts_by_health: Record<HealthStatus, number>
  projects: Array<{
    project_id: string
    name: string
    health_status: HealthStatus
    enabled: boolean
    demo_mode: boolean
    last_app: number | null
    last_probe: number
    last_contact: number | null
    uptime_14d_pct: number | null
  }>
}

/**
 * Constant-query-count (2 SQL statements) dashboard aggregation across all user projects.
 */
export async function getOwnerDashboardStats(
  db: D1Database,
  userId: string,
  now: number,
  limit = 50
): Promise<DashboardSummary> {
  const boundedLimit = Math.min(100, Math.max(1, limit))
  const projectsRes = await db
    .prepare(
      `SELECT p.id, p.token_digest, p.enrolled, p.interval_s, p.last_app, p.last_probe, p.last_contact, p.enabled,
              pc.name, pc.demo_mode
       FROM project_memberships pm
       JOIN projects p ON p.id = pm.project_id
       JOIN project_configs pc ON pc.project_id = p.id
       WHERE pm.user_id = ?
       ORDER BY p.enrolled DESC
       LIMIT ?`
    )
    .bind(userId, boundedLimit)
    .all<{
      id: string
      token_digest: string
      enrolled: number
      interval_s: number
      last_app: number | null
      last_probe: number
      last_contact: number | null
      enabled: number
      name: string
      demo_mode: number
    }>()

  const rows = projectsRes.results
  const counts: Record<HealthStatus, number> = {
    verified: 0,
    degraded: 0,
    failed: 0,
    unknown: 0
  }

  if (rows.length === 0) {
    return { total_projects: 0, counts_by_health: counts, projects: [] }
  }

  const ids = rows.map(r => r.id)
  const placeholders = ids.map(() => '?').join(',')
  const cutoffDay = Math.floor(now / 86400) - 14
  const runsRes = await db
    .prepare(
      `SELECT project_id, day, result
       FROM runs
       WHERE project_id IN (${placeholders}) AND day >= ?
       ORDER BY day DESC`
    )
    .bind(...ids, cutoffDay)
    .all<{ project_id: string; day: number; result: RunResult }>()

  const runsByProject = new Map<string, Array<{ day: number; result: RunResult }>>()
  for (const run of runsRes.results) {
    const list = runsByProject.get(run.project_id)
    if (list) list.push(run)
    else runsByProject.set(run.project_id, [run])
  }

  const projects = rows.map(p => {
    const pRuns = runsByProject.get(p.id) ?? []
    const health = computeHealthStatus(p, pRuns, now)
    counts[health] += 1
    const nonSkipped = pRuns.filter(r => r.result !== 'skipped' && r.result !== 'pending')
    const okCount = nonSkipped.filter(r => r.result === 'ok').length
    const uptime = nonSkipped.length > 0 ? Math.round((okCount / nonSkipped.length) * 1000) / 10 : null
    return {
      project_id: p.id,
      name: p.name,
      health_status: health,
      enabled: p.enabled === 1,
      demo_mode: p.demo_mode === 1,
      last_app: p.last_app,
      last_probe: p.last_probe,
      last_contact: p.last_contact,
      uptime_14d_pct: uptime
    }
  })

  return { total_projects: projects.length, counts_by_health: counts, projects }
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function renderHealthBadgeSvg(label: string, status: HealthStatus): string {
  const palette: Record<HealthStatus, { text: string; color: string }> = {
    verified: { text: 'verified', color: '#16a34a' },
    degraded: { text: 'degraded', color: '#d97706' },
    failed: { text: 'failed', color: '#dc2626' },
    unknown: { text: 'unknown', color: '#6b7280' }
  }
  const { text, color } = palette[status]
  const safeLabel = escapeXml(label.slice(0, 32))
  const lw = Math.max(60, safeLabel.length * 7 + 16)
  const rw = Math.max(58, text.length * 7 + 16)
  const total = lw + rw
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${safeLabel}: ${text}">
  <rect width="${lw}" height="20" rx="3" fill="#1f2937"/>
  <rect x="${lw}" width="${rw}" height="20" rx="3" fill="${color}"/>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,sans-serif" font-size="11">
    <text x="${lw / 2}" y="14">${safeLabel}</text>
    <text x="${lw + rw / 2}" y="14">${text}</text>
  </g>
</svg>`
}
