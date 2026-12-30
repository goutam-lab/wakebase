export type ProbeResult =
  | 'ok'
  | 'denied'
  | 'unexpected'
  | 'network'
  | 'timeout'
  | 'rate_limited'
  | 'upstream'
  | 'configuration'

export type RunResult = 'pending' | 'skipped' | ProbeResult

export type HealthStatus = 'verified' | 'degraded' | 'failed' | 'unknown'

export interface ProjectRow {
  id: string
  token_digest: string
  enrolled: number
  interval_s: number
  last_app: number | null
  last_probe: number
  last_contact: number | null
  enabled: number
}

export interface RunRow {
  project_id: string
  day: number
  started: number
  lease_id: string
  expires: number
  result: RunResult
  duration_ms: number | null
}

export interface ProjectConfigRow {
  project_id: string
  name: string
  supabase_host: string | null
  cron_schedule: string
  demo_mode: number
  retry_max_attempts: number
  retry_base_delay_ms: number
  timeout_ms: number
  updated_at: number
}

export type DecisionResponse =
  | { status: 'pending'; day: number; lease_id: string; expires: number }
  | { status: 'skip'; day: number; reason: 'active_app' | 'within_interval' | 'disabled' }
  | { status: 'duplicate'; day: number; reason: 'already_handled' | 'lease_active' }

export interface ProjectStatusSnapshot {
  project_id: string
  name: string
  enabled: boolean
  demo_mode: boolean
  interval_s: number
  enrolled: number
  last_app: number | null
  last_probe: number
  last_contact: number | null
  next_eligible_at: number
  schedule_overdue: boolean
  health_status: HealthStatus
  recent_runs: Array<{
    day: number
    started: number
    result: RunResult
    duration_ms: number | null
  }>
}

export interface ApiErrorEnvelope {
  error: {
    code: string
    message: string
    request_id: string
  }
}

export interface PaginatedResponse<T> {
  items: T[]
  next_cursor: string | null
}

export type ExecutionSource = 'vercel_cron' | 'manual_cli' | 'worker_api' | 'demo'

export type ExecutionDecision = 'pending' | 'skipped' | 'duplicate' | 'ok' | 'failed' | 'unknown'

export interface SchedulerExecutionRecord {
  id: string
  project_id: string
  executed_at: number
  source: ExecutionSource
  decision: ExecutionDecision
  skip_reason: string | null
  failure_reason: string | null
  recovery_of_id: string | null
  duration_ms: number | null
}

export interface MaintenanceExecutionRecord {
  id: string
  executed_at: number
  deleted_runs: number
  deleted_scheduler_logs: number
  missed_alerts: number
  duration_ms: number
  status: 'ok' | 'error'
}

export type Clock = () => number
