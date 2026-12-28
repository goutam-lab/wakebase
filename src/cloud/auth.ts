import type { D1Database } from './db.ts'
import type { ProjectRow } from '../shared/types.ts'
import {
  generateToken,
  hashPassword,
  randomHex,
  sha256Hex,
  signHmacSha256,
  verifyHmacSha256,
  verifyPassword
} from '../shared/crypto.ts'
import { ValidationError } from '../shared/validation.ts'

export interface OwnerSession {
  user_id: string
  email: string
  exp: number
}

export async function registerOwner(
  db: D1Database,
  email: string,
  password: string,
  now: number
): Promise<{ user_id: string; email: string }> {
  if (password.length < 10) {
    throw new ValidationError('Password must be at least 10 characters', 'weak_password', 400)
  }
  const existing = await db
    .prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>()
  if (existing) {
    throw new ValidationError('Email already registered', 'email_exists', 409)
  }
  const userId = 'usr_' + randomHex(12)
  const passwordHash = await hashPassword(password)
  await db
    .prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .bind(userId, email, passwordHash, now)
    .run()
  return { user_id: userId, email }
}

const b64Enc = new TextEncoder()
const b64Dec = new TextDecoder()

function toBase64Url(text: string): string {
  const bytes = b64Enc.encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4))
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/') + pad
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return b64Dec.decode(bytes)
}

export async function authenticateOwner(
  db: D1Database,
  email: string,
  password: string,
  signingSecret: string,
  now: number,
  ttlSeconds = 86400
): Promise<{ token: string; user_id: string; email: string; expires_at: number }> {
  const user = await db
    .prepare('SELECT id, email, password_hash FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string; password_hash: string }>()
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw new ValidationError('Invalid email or password', 'invalid_credentials', 401)
  }
  const exp = now + ttlSeconds
  const payload = toBase64Url(JSON.stringify({ user_id: user.id, email: user.email, exp }))
  const sig = await signHmacSha256(signingSecret, payload)
  return {
    token: `wb_usr_${payload}.${sig}`,
    user_id: user.id,
    email: user.email,
    expires_at: exp
  }
}

export async function verifyOwnerToken(
  authHeader: string | null,
  signingSecret: string,
  now: number
): Promise<OwnerSession> {
  if (!authHeader?.startsWith('Bearer wb_usr_')) {
    throw new ValidationError('Missing or invalid owner bearer token', 'unauthorized', 401)
  }
  const raw = authHeader.slice('Bearer wb_usr_'.length)
  const dot = raw.indexOf('.')
  if (dot <= 0) throw new ValidationError('Malformed owner token', 'unauthorized', 401)
  const payload = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  if (!(await verifyHmacSha256(signingSecret, payload, sig))) {
    throw new ValidationError('Invalid owner token signature', 'unauthorized', 401)
  }
  let parsed: OwnerSession
  try {
    parsed = JSON.parse(fromBase64Url(payload)) as OwnerSession
  } catch {
    throw new ValidationError('Malformed owner token payload', 'unauthorized', 401)
  }
  if (!parsed.user_id || !parsed.exp || parsed.exp <= now) {
    throw new ValidationError('Owner token expired', 'token_expired', 401)
  }
  return parsed
}

export async function createPairingInvite(
  db: D1Database,
  ownerId: string,
  projectName: string,
  intervalS: number,
  now: number,
  ttlS = 900
): Promise<{ invite_id: string; invite_code: string; expires_at: number }> {
  const inviteId = 'pair_' + randomHex(12)
  const inviteCode = generateToken('wb_pair_')
  const digest = await sha256Hex(inviteCode)
  const expiresAt = now + ttlS
  await db
    .prepare(
      'INSERT INTO pairing_requests (id, owner_id, invite_digest, project_name, interval_s, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(inviteId, ownerId, digest, projectName, intervalS, now, expiresAt)
    .run()
  return { invite_id: inviteId, invite_code: inviteCode, expires_at: expiresAt }
}

export async function completePairing(
  db: D1Database,
  inviteCode: string,
  initialProbeOk: boolean,
  supabaseHost: string | null,
  now: number
): Promise<{ project_id: string; project_token: string; name: string; interval_s: number }> {
  if (!initialProbeOk) {
    throw new ValidationError(
      'Pairing requires a verified initial probe result',
      'initial_probe_required',
      400
    )
  }
  const inviteDigest = await sha256Hex(inviteCode)
  const req = await db
    .prepare(
      'SELECT id, owner_id, project_name, interval_s, expires_at, used_at FROM pairing_requests WHERE invite_digest = ?'
    )
    .bind(inviteDigest)
    .first<{
      id: string
      owner_id: string
      project_name: string
      interval_s: number
      expires_at: number
      used_at: number | null
    }>()

  if (!req || req.used_at !== null || req.expires_at <= now) {
    throw new ValidationError('Invalid, used, or expired pairing invite', 'invalid_invite', 401)
  }

  const projectId = 'prj_' + randomHex(12)
  const projectToken = generateToken('wb_tok_')
  const tokenDigest = await sha256Hex(projectToken)
  const tokenId = 'tok_' + randomHex(12)

  // Atomic conditional consume on pairing_requests + project creation
  const consumeRes = await db
    .prepare(
      'UPDATE pairing_requests SET used_at = ?, project_id = NULL WHERE id = ? AND used_at IS NULL AND expires_at > ?'
    )
    .bind(now, req.id, now)
    .run()
  if (consumeRes.meta.changes !== 1) {
    throw new ValidationError('Pairing invite already consumed', 'invalid_invite', 409)
  }

  await db.batch([
    db
      .prepare(
        'INSERT INTO projects (id, token_digest, enrolled, interval_s, last_probe, enabled) VALUES (?, ?, ?, ?, ?, 1)'
      )
      .bind(projectId, tokenDigest, now, req.interval_s, now),
    db
      .prepare('UPDATE pairing_requests SET project_id = ? WHERE id = ?')
      .bind(projectId, req.id),
    db
      .prepare(
        'INSERT INTO project_memberships (project_id, user_id, role, created_at) VALUES (?, ?, ?, ?)'
      )
      .bind(projectId, req.owner_id, 'owner', now),
    db
      .prepare(
        'INSERT INTO project_configs (project_id, name, supabase_host, updated_at) VALUES (?, ?, ?, ?)'
      )
      .bind(projectId, req.project_name, supabaseHost, now),
    db
      .prepare(
        'INSERT INTO runtime_tokens (id, project_id, token_digest, label, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .bind(tokenId, projectId, tokenDigest, 'initial', now)
  ])

  return {
    project_id: projectId,
    project_token: projectToken,
    name: req.project_name,
    interval_s: req.interval_s
  }
}

export async function authenticateProjectToken(
  db: D1Database,
  authHeader: string | null,
  now: number
): Promise<ProjectRow> {
  if (!authHeader?.startsWith('Bearer wb_tok_')) {
    throw new ValidationError('Missing or invalid project token', 'unauthorized', 401)
  }
  const token = authHeader.slice('Bearer '.length)
  const digest = await sha256Hex(token)
  const row = await db
    .prepare(
      `SELECT p.id, p.token_digest, p.enrolled, p.interval_s, p.last_app, p.last_probe, p.last_contact, p.enabled
       FROM runtime_tokens rt
       JOIN projects p ON p.id = rt.project_id
       WHERE rt.token_digest = ?
         AND rt.revoked_at IS NULL
         AND (rt.expires_at IS NULL OR rt.expires_at > ?)`
    )
    .bind(digest, now)
    .first<ProjectRow>()

  if (!row) {
    throw new ValidationError('Unauthorized or revoked project token', 'unauthorized', 401)
  }
  return row
}

export async function rotateProjectToken(
  db: D1Database,
  projectId: string,
  label: string,
  revokeExisting: boolean,
  now: number
): Promise<{ token_id: string; project_token: string }> {
  const newToken = generateToken('wb_tok_')
  const digest = await sha256Hex(newToken)
  const tokenId = 'tok_' + randomHex(12)
  const stmts = []
  if (revokeExisting) {
    stmts.push(
      db
        .prepare('UPDATE runtime_tokens SET revoked_at = ? WHERE project_id = ? AND revoked_at IS NULL')
        .bind(now, projectId)
    )
  }
  stmts.push(
    db
      .prepare(
        'INSERT INTO runtime_tokens (id, project_id, token_digest, label, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .bind(tokenId, projectId, digest, label, now),
    db.prepare('UPDATE projects SET token_digest = ? WHERE id = ?').bind(digest, projectId)
  )
  await db.batch(stmts)
  return { token_id: tokenId, project_token: newToken }
}

export async function revokeProjectToken(
  db: D1Database,
  projectId: string,
  tokenId: string,
  now: number
): Promise<boolean> {
  const res = await db
    .prepare(
      'UPDATE runtime_tokens SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL'
    )
    .bind(now, tokenId, projectId)
    .run()
  return res.meta.changes > 0
}

export async function requireProjectOwner(
  db: D1Database,
  projectId: string,
  userId: string
): Promise<void> {
  const row = await db
    .prepare('SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?')
    .bind(projectId, userId)
    .first<{ role: string }>()
  // Do not disclose project existence on failed authz
  if (!row || row.role !== 'owner') {
    throw new ValidationError('Forbidden', 'forbidden', 403)
  }
}
