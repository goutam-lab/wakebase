import { SqliteD1Adapter } from '../src/cloud/db.ts'
import { applyMigrations } from '../src/cloud/migrations.ts'
import { cleanupExpiredRuns, decideHeartbeat, finishHeartbeat } from '../src/cloud/heartbeat.ts'
import { getOwnerDashboardStats } from '../src/cloud/monitoring.ts'
import { randomHex } from '../src/shared/crypto.ts'
import type { ProjectRow } from '../src/shared/types.ts'

async function runBenchmark() {
  const db = new SqliteD1Adapter(':memory:')
  await applyMigrations(db)
  const now = 1_700_000_000
  const ownerId = 'usr_bench'
  await db
    .prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .bind(ownerId, 'bench@example.com', 'pbkdf2$100000$00$00', now)
    .run()

  let inserted = 0
  const results: Array<Record<string, unknown>> = []

  for (const target of [100, 1000, 10000]) {
    db.raw.exec('BEGIN;')
    const insProj = db.raw.prepare(
      'INSERT INTO projects (id, token_digest, enrolled, interval_s, last_probe, last_contact, enabled) VALUES (?, ?, ?, 432000, ?, ?, 1)'
    )
    const insMem = db.raw.prepare(
      'INSERT INTO project_memberships (project_id, user_id, role, created_at) VALUES (?, ?, ?, ?)'
    )
    const insCfg = db.raw.prepare(
      'INSERT INTO project_configs (project_id, name, updated_at) VALUES (?, ?, ?)'
    )
    const insRun = db.raw.prepare(
      'INSERT INTO runs (project_id, day, started, lease_id, expires, result, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    const baseDay = Math.floor(now / 86400)
    while (inserted < target) {
      const id = `prj_${inserted}`
      const digest = inserted.toString(16).padStart(64, '0')
      insProj.run(id, digest, now - 86400 * 10, now - 86400 * 5, now - 3600)
      insMem.run(id, ownerId, 'owner', now)
      insCfg.run(id, `app-${inserted}`, now)
      insRun.run(id, baseDay - 1, now - 86400, `l_${inserted}`, now - 86340, 'ok', 95)
      inserted += 1
    }
    db.raw.exec('COMMIT;')

    // 1. Dashboard query count & latency (top 50 page)
    db.resetQueryCount()
    const t0 = performance.now()
    const dash = await getOwnerDashboardStats(db, ownerId, now, 50)
    const dashMs = performance.now() - t0
    const dashQueries = db.queryCount

    // 2. Heartbeat decision latency on due project
    const sampleProj = (await db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .bind(`prj_${target - 1}`)
      .first<ProjectRow>())!
    db.resetQueryCount()
    const t1 = performance.now()
    const dec = await decideHeartbeat(db, sampleProj, now, 'lease_' + randomHex(8))
    const decMs = performance.now() - t1
    const decQueries = db.queryCount
    if (dec.status === 'pending') {
      await finishHeartbeat(db, sampleProj.id, dec.day, dec.lease_id, 'ok', 100, now + 1)
    }

    // 3. Concurrent duplicate prevention (20 parallel claims on same project)
    const concProj = (await db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .bind(`prj_${target - 2}`)
      .first<ProjectRow>())!
    const concRes = await Promise.all(
      Array.from({ length: 20 }, (_, i) => decideHeartbeat(db, concProj, now, `conc_${i}`))
    )
    const pendingCount = concRes.filter(r => r.status === 'pending').length
    const dupCount = concRes.filter(r => r.status === 'duplicate').length

    // 4. Cleanup batch latency
    const t2 = performance.now()
    await cleanupExpiredRuns(db, now + 20 * 86400, 200)
    const cleanMs = performance.now() - t2

    const memMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
    results.push({
      projects: target,
      dashboard_items: dash.total_projects,
      dashboard_queries: dashQueries,
      dashboard_ms: Math.round(dashMs * 100) / 100,
      decision_queries: decQueries,
      decision_ms: Math.round(decMs * 100) / 100,
      concurrent_pending: pendingCount,
      concurrent_duplicate: dupCount,
      cleanup_ms: Math.round(cleanMs * 100) / 100,
      rss_mb: memMb
    })
  }

  console.log(JSON.stringify(results, null, 2))
  db.close()
}

runBenchmark().catch(err => {
  console.error(err)
  process.exitCode = 1
})
