export interface WakeBaseClientOptions {
  cloudUrl?: string
  projectToken?: string
  suppressMs?: number
  fetcher?: typeof fetch
  waitUntil?: (promise: Promise<unknown>) => void
  now?: () => number
  allowInsecureLocalTest?: boolean
}

export function resetActivitySuppressionForTests(): void
export function wrapSupabaseClient<T extends object>(client: T, options: WakeBaseClientOptions): T
