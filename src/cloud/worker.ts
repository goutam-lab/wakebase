import { cleanupExpiredRuns } from './heartbeat.ts'
import { dispatchNotification, LocalTestTransport } from './notifications.ts'
import { handleApiRequest, type WorkerEnv } from './router.ts'

export async function runScheduledMaintenance(env: WorkerEnv): Promise<{
  deleted_runs: number
  missed_alerts: number
}> {
  const now = env.CLOCK ? env.CLOCK() : Math.floor(Date.now() / 1000)
  const deletedRuns = await cleanupExpiredRuns(env.DB, now, 200)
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
  let missedAlerts = 0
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
  return { deleted_runs: deletedRuns, missed_alerts: missedAlerts }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleApiRequest(request, env)
  },
  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    await runScheduledMaintenance(env)
  }
}
