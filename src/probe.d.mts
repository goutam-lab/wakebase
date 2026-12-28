export function authorized(header: string | null, secret: string | undefined): boolean
export function probe(
  env: Record<string, string | undefined>,
  send?: typeof fetch,
  options?: {
    timeoutMs?: number
    maxAttempts?: number
    baseDelayMs?: number
    maxDelayMs?: number
    budgetMs?: number
  }
): Promise<string>
export function handle(
  request: Request,
  env: Record<string, string | undefined>,
  send?: typeof fetch
): Promise<Response>
