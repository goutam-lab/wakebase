import type { D1Database } from './db.ts'
import type {
  DecisionResponse,
  HealthStatus,
  ProbeResult,
  ProjectRow,
  ProjectStatusSnapshot,
  RunResult,
  RunRow
} from '../shared/types.ts'
import { generateToken } from '../shared/crypto.ts'

const DAY_S = 86400
const OVERDUE_CONTACT_S = 36 * 3600
const RETENTION_DAYS = 14

const CLAIM_SQL = `
INSERT INTO runs(project_id, day, started, lease_id, expires, result)
SELECT id, CAST(?2 AS INTEGER) / 86400, CAST(?2 AS INTEGER), ?3, CAST(?2 AS INTEGER) + 60,
  CASE WHEN max(coalesce(last_app, 0), last_probe) + interval_s <= CAST(?2 AS INTEGER) THEN 'pending' ELSE 'skipped' END
FROM projects
WHERE id = ?1 AND enabled = 1
  AND NOT EXISTS(
    SELECT 1 FROM runs
    WHERE project_id = ?1 AND day = (CAST(?2 AS INTEGER) / 86400) - 1 AND result = 'pending' AND expires > CAST(?2 AS INTEGER)
  )
ON CONFLICT(project_id, day) DO UPDATE SET
  started = excluded.started,
  lease_id = excluded.lease_id,
  expires = excluded.expires,
  result = excluded.result
WHERE runs.result = 'pending' AND runs.expires <= CAST(?2 AS INTEGER)
RETURNING result, lease_id;
`

const FINISH_SQL = `
UPDATE runs SET result = ?4, duration_ms = ?5
WHERE project_id = ?1 AND day = ?2 AND lease_id = ?3 AND expires > ?6 AND result = 'pending'
  AND ?4 NOT IN ('skipped', 'pending')
RETURNING result;
`

export async function recordActivity(
  db: D1Database,
  projectId: string,
  now: number
): Promise<boolean> {
  const res = await db
    .prepare(
      'UPDATE projects SET last_app = max(coalesce(last_app, 0), ?) WHERE id = ? AND enabled = 1'
    )
    .bind(now, projectId)
    .run()
  return res.meta.changes > 0
}

export async function decideHeartbeat(
  db: D1Database,
  project: ProjectRow,
  now: number,
  leaseId = generateToken('wb_lease_')
): Promise<DecisionResponse> {
  const day = Math.floor(now / DAY_S)
  if (project.enabled !== 1) {
    await db
      .prepare('UPDATE projects SET last_contact = max(coalesce(last_contact, 0), ?) WHERE id = ?')
      .bind(now, project.id)
      .run()
    return { status: 'skip', day, reason: 'disabled' }
  }

  const [, claimRes] = await db.batch<{ result: RunResult; lease_id: string }>([
    db
      .prepare('UPDATE projects SET last_contact = max(coalesce(last_contact, 0), ?) WHERE id = ?')
      .bind(now, project.id),
    db.prepare(CLAIM_SQL).bind(project.id, now, leaseId)
  ])

  const row = claimRes?.results[0]
  if (!row) {
    const existing = await db
      .prepare('SELECT result, expires FROM runs WHERE project_id = ? AND day = ?')
      .bind(project.id, day)
      .first<{ result: RunResult; expires: number }>()
    if (existing?.result === 'pending' && existing.expires > now) {
      return { status: 'duplicate', day, reason: 'lease_active' }
    }
    return { status: 'duplicate', day, reason: 'already_handled' }
  }

  if (row.result === 'skipped') {
    const activeApp =
      project.last_app !== null && project.last_app >= project.last_probe
    return {
      status: 'skip',
      day,
      reason: activeApp ? 'active_app' : 'within_interval'
    }
  }

  return { status: 'pending', day, lease_id: row.lease_id, expires: now + 60 }
}

export async function finishHeartbeat(
  db: D1Database,
  projectId: string,
  day: number,
  leaseId: string,
  result: ProbeResult,
  durationMs: number,
  now: number
): Promise<boolean> {
  const boundedDuration = Math.min(8000, Math.max(0, Math.round(durationMs)))
  const res = await db
    .prepare(FINISH_SQL)
    .bind(projectId, day, leaseId, result, boundedDuration, now)
    .first<{ result: RunResult }>()
  return res !== null
}

export function computeHealthStatus(
  project: ProjectRow,
  recentRuns: Array<{ result: RunResult }>,
  now: number
): HealthStatus {
  if (project.last_contact === null) return 'unknown'
  if (now - project.last_contact > OVERDUE_CONTACT_S) return 'unknown'
  const lastNonSkipped = recentRuns.find(r => r.result !== 'skipped' && r.result !== 'pending')
  if (lastNonSkipped && lastNonSkipped.result !== 'ok') return 'failed'
  if (now - project.last_contact > 28 * 3600) return 'degraded'
  return 'verified'
}

export async function getProjectStatus(
  db: D1Database,
  project: ProjectRow,
  projectName: string,
  demoMode: boolean,
  now: number
): Promise<ProjectStatusSnapshot> {
  const cutoffDay = Math.floor(now / DAY_S) - RETENTION_DAYS
  const runsRes = await db
    .prepare(
      'SELECT day, started, result, duration_ms FROM runs WHERE project_id = ? AND day >= ? ORDER BY day DESC LIMIT 14'
    )
    .bind(project.id, cutoffDay)
    .all<Pick<RunRow, 'day' | 'started' | 'result' | 'duration_ms'>>()

  const lastActivity = Math.max(project.last_app ?? 0, project.last_probe)
  const nextEligibleAt = lastActivity + project.interval_s
  const scheduleOverdue =
    project.last_contact !== null && now - project.last_contact > OVERDUE_CONTACT_S

  return {
    project_id: project.id,
    name: projectName,
    enabled: project.enabled === 1,
    demo_mode: demoMode,
    interval_s: project.interval_s,
    enrolled: project.enrolled,
    last_app: project.last_app,
    last_probe: project.last_probe,
    last_contact: project.last_contact,
    next_eligible_at: nextEligibleAt,
    schedule_overdue: scheduleOverdue,
    health_status: computeHealthStatus(project, runsRes.results, now),
    recent_runs: runsRes.results
  }
}

export async function cleanupExpiredRuns(
  db: D1Database,
  now: number,
  batchLimit = 200
): Promise<number> {
  const cutoff = now - RETENTION_DAYS * DAY_S
  const res = await db
    .prepare(
      'DELETE FROM runs WHERE rowid IN (SELECT rowid FROM runs WHERE started < ? LIMIT ?)'
    )
    .bind(cutoff, batchLimit)
    .run()
  return res.meta.changes
}
