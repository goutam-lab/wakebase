import fs from 'node:fs'
import path from 'node:path'
import type { D1Database } from './db.ts'

export interface MigrationFile {
  id: string
  sql: string
}

export function loadMigrationsFromDir(dir = path.resolve('db/migrations')): MigrationFile[] {
  const files = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.sql'))
    .sort()
  return files.map(f => ({
    id: f.replace(/\.sql$/, ''),
    sql: fs.readFileSync(path.join(dir, f), 'utf8')
  }))
}

export async function applyMigrations(
  db: D1Database,
  migrations: MigrationFile[] = loadMigrationsFromDir()
): Promise<string[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT;
  `)

  const appliedRes = await db.prepare('SELECT id FROM schema_migrations').all<{ id: string }>()
  const applied = new Set(appliedRes.results.map(r => r.id))
  const newlyApplied: string[] = []
  const now = Math.floor(Date.now() / 1000)

  for (const m of migrations) {
    if (applied.has(m.id)) continue
    await db.exec(m.sql)
    await db
      .prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)')
      .bind(m.id, now)
      .run()
    newlyApplied.push(m.id)
  }
  return newlyApplied
}
