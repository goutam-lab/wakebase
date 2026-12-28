export interface ProjectAuditReport {
  package_name: string | null
  app_roots: string[]
  has_next: boolean
  has_supabase: boolean
  supabase_files: Array<{
    file: string
    kind: 'server' | 'client_component'
    uses_create_client: boolean
  }>
  env_example_keys: string[]
  existing_crons: Array<{ path: string; schedule: string }>
  findings: Array<{ level: 'ok' | 'warn' | 'error'; message: string }>
}

export function auditProject(cwd: string): ProjectAuditReport
