import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export interface D1Meta {
  changes: number
  last_row_id: number
  duration: number
}

export interface D1Result<T = Record<string, unknown>> {
  results: T[]
  success: boolean
  meta: D1Meta
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run(): Promise<D1Result>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<Array<D1Result<T>>>
  exec(query: string): Promise<{ count: number; duration: number }>
}

interface BoundStatement {
  sql: string
  params: SQLInputValue[]
}

class SqlitePreparedStatement implements D1PreparedStatement {
  private readonly adapter: SqliteD1Adapter
  private readonly sql: string
  private params: SQLInputValue[] = []

  constructor(adapter: SqliteD1Adapter, sql: string) {
    this.adapter = adapter
    this.sql = sql
  }

  bind(...values: unknown[]): D1PreparedStatement {
    this.params = values.map(v => {
      if (v === undefined) return null
      if (typeof v === 'boolean') return v ? 1 : 0
      return v as SQLInputValue
    })
    return this
  }

  toBound(): BoundStatement {
    return { sql: this.sql, params: this.params }
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const res = await this.all<Record<string, unknown>>()
    const row = res.results[0]
    if (!row) return null
    if (colName !== undefined) return (row[colName] as T) ?? null
    return row as T
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.adapter.executeOne<T>(this.sql, this.params)
  }

  async run(): Promise<D1Result> {
    return this.adapter.executeOne(this.sql, this.params)
  }
}

/**
 * Local Cloudflare D1-compatible adapter backed by Node 24's built-in node:sqlite.
 * Tracks SQL statement counts so N+1 regressions fail deterministically in tests.
 */
export class SqliteD1Adapter implements D1Database {
  readonly raw: DatabaseSync
  queryCount = 0

  constructor(path = ':memory:') {
    this.raw = new DatabaseSync(path)
    this.raw.exec('PRAGMA foreign_keys = ON;')
  }

  resetQueryCount(): void {
    this.queryCount = 0
  }

  prepare(query: string): D1PreparedStatement {
    return new SqlitePreparedStatement(this, query)
  }

  executeOne<T = Record<string, unknown>>(sql: string, params: SQLInputValue[]): D1Result<T> {
    const t0 = performance.now()
    this.queryCount += 1
    const stmt = this.raw.prepare(sql)
    const trimmed = sql.trimStart().toUpperCase()
    const returnsRows =
      trimmed.startsWith('SELECT') ||
      trimmed.startsWith('WITH') ||
      trimmed.startsWith('EXPLAIN') ||
      /\bRETURNING\b/i.test(sql)

    if (returnsRows) {
      const rows = stmt.all(...params) as T[]
      return {
        results: rows,
        success: true,
        meta: { changes: 0, last_row_id: 0, duration: performance.now() - t0 }
      }
    }
    const info = stmt.run(...params)
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        duration: performance.now() - t0
      }
    }
  }

  async batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[]
  ): Promise<Array<D1Result<T>>> {
    this.raw.exec('BEGIN IMMEDIATE;')
    try {
      const results: Array<D1Result<T>> = []
      for (const s of statements) {
        if (!(s instanceof SqlitePreparedStatement)) {
          throw new Error('Unsupported statement in batch')
        }
        const bound = s.toBound()
        results.push(this.executeOne<T>(bound.sql, bound.params))
      }
      this.raw.exec('COMMIT;')
      return results
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK;')
      } catch {}
      throw err
    }
  }

  async exec(query: string): Promise<{ count: number; duration: number }> {
    const t0 = performance.now()
    this.raw.exec(query)
    return { count: 1, duration: performance.now() - t0 }
  }

  explainQueryPlan(sql: string, params: SQLInputValue[] = []): string[] {
    const rows = this.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{
      detail?: string
    }>
    return rows.map(r => r.detail ?? JSON.stringify(r))
  }

  close(): void {
    this.raw.close()
  }
}
