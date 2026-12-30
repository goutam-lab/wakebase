import { cleanupExpiredRuns } from './heartbeat.ts'
import { cleanupSchedulerExecutions, recordMaintenanceExecution } from './monitoring.ts'
import { dispatchNotification, LocalTestTransport } from './notifications.ts'
import { handleApiRequest, type WorkerEnv } from './router.ts'

export async function runScheduledMaintenance(env: WorkerEnv): Promise<{
  deleted_runs: number
  deleted_scheduler_logs: number
  missed_alerts: number
}> {
  const t0 = Date.now()
  const now = env.CLOCK ? env.CLOCK() : Math.floor(Date.now() / 1000)
  let deletedRuns = 0
  let deletedLogs = 0
  let missedAlerts = 0
  let status: 'ok' | 'error' = 'ok'

  try {
    deletedRuns = await cleanupExpiredRuns(env.DB, now, 200)
    deletedLogs = await cleanupSchedulerExecutions(env.DB, now, 200)
    const overdueCutoff = now - 36 * 3600
    const overdueRes = await env.DB.prepare(
      'SELECT id FROM projects WHERE enabled = 1 AND last_contact IS NOT NULL AND last_contact < ? LIMIT 100'
    )
      .bind(overdueCutoff)
      .all<{ id: string }>()

    const transports = env.TRANSPORTS ?? {
      email: new LocalTestTransport(),
      discord: new LocalTestTransport()
    }
    for (const row of overdueRes.results) {
      const res = await dispatchNotification(
        env.DB,
        row.id,
        env.MASTER_KEY_HEX,
        'missed_run',
        'No scheduled heartbeat contact received in over 36 hours',
        now,
        transports
      )
      if (res.some(r => r.status === 'sent')) missedAlerts += 1
    }
  } catch {
    status = 'error'
  }

  try {
    await recordMaintenanceExecution(env.DB, {
      executed_at: now,
      deleted_runs: deletedRuns,
      deleted_scheduler_logs: deletedLogs,
      missed_alerts: missedAlerts,
      duration_ms: Math.max(0, Date.now() - t0),
      status
    })
  } catch {}

  return { deleted_runs: deletedRuns, deleted_scheduler_logs: deletedLogs, missed_alerts: missedAlerts }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleApiRequest(request, env)
  },
  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    await runScheduledMaintenance(env)
  }
}
