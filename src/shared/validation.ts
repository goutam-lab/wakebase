import type { ProbeResult } from './types.ts'

export const VALID_PROBE_RESULTS: ReadonlySet<ProbeResult> = new Set([
  'ok',
  'denied',
  'unexpected',
  'network',
  'timeout',
  'rate_limited',
  'upstream',
  'configuration'
])

export class ValidationError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, code = 'bad_request', status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

export async function readBoundedJson<T extends Record<string, unknown>>(
  request: Request,
  maxBytes = 1024,
  allowedKeys?: readonly string[]
): Promise<T> {
  const contentType = request.headers.get('content-type') || ''
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new ValidationError('Content-Type must be application/json', 'unsupported_media_type', 415)
  }
  const raw = await request.text()
  if (new TextEncoder().encode(raw).length > maxBytes) {
    throw new ValidationError(`Request body exceeds ${maxBytes} bytes`, 'payload_too_large', 413)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ValidationError('Malformed JSON body', 'invalid_json', 400)
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new ValidationError('Request body must be a JSON object', 'invalid_body', 400)
  }
  const obj = parsed as Record<string, unknown>
  if (allowedKeys) {
    const allowed = new Set(allowedKeys)
    for (const key of Object.keys(obj)) {
      if (!allowed.has(key)) {
        throw new ValidationError(`Unexpected field: ${key}`, 'unexpected_field', 400)
      }
    }
  }
  return obj as T
}

export async function requireEmptyBody(request: Request): Promise<void> {
  const raw = await request.text()
  if (raw.trim().length > 0) {
    throw new ValidationError('Request body must be empty', 'unexpected_body', 400)
  }
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^fc00:/i,
  /^fe80:/i,
  /\.local$/i,
  /\.internal$/i
]

/**
 * SSRF-safe URL validation for external endpoints (webhooks, Supabase hosts).
 * Requires HTTPS, no credentials in URL, and rejects private/loopback/link-local hosts.
 */
export function validateSafeHttpsUrl(rawUrl: string, allowedHosts?: RegExp): URL {
  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    throw new ValidationError('Invalid URL', 'invalid_url', 400)
  }
  if (u.protocol !== 'https:') {
    throw new ValidationError('HTTPS is required', 'insecure_url', 400)
  }
  if (u.username || u.password) {
    throw new ValidationError('Credentials in URL are forbidden', 'url_credentials', 400)
  }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (PRIVATE_HOST_PATTERNS.some(rx => rx.test(host))) {
    throw new ValidationError('Private or loopback hosts are forbidden', 'ssrf_blocked', 400)
  }
  if (allowedHosts && !allowedHosts.test(host)) {
    throw new ValidationError('Host is not in the allowed domain pattern', 'disallowed_host', 400)
  }
  return u
}

export function validateEmail(email: unknown): string {
  if (typeof email !== 'string' || email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Invalid email address', 'invalid_email', 400)
  }
  return email.trim().toLowerCase()
}

export function validateIntervalSeconds(val: unknown): number {
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 86400 || val > 604800) {
    throw new ValidationError('interval_s must be an integer between 86400 and 604800', 'invalid_interval', 400)
  }
  return val
}
