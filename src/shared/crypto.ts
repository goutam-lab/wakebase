const enc = new TextEncoder()
const dec = new TextDecoder()

export function randomHex(bytes = 32): string {
  const buf = new Uint8Array(bytes)
  globalThis.crypto.getRandomValues(buf)
  return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('')
}

export function generateToken(prefix: 'wb_tok_' | 'wb_pair_' | 'wb_usr_' | 'wb_lease_'): string {
  return prefix + randomHex(prefix === 'wb_lease_' ? 16 : 32)
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', enc.encode(input))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  if (ab.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ab.length; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0)
  }
  return diff === 0
}

export async function hashPassword(password: string, saltHex?: string): Promise<string> {
  const salt = saltHex ?? randomHex(16)
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  )
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(salt), iterations: 100_000, hash: 'SHA-256' },
    key,
    256
  )
  const derivedHex = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('')
  return `pbkdf2$100000$${salt}$${derivedHex}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false
  const salt = parts[2]
  if (!salt) return false
  const expected = await hashPassword(password, salt)
  return timingSafeEqualStr(expected, stored)
}

export async function signHmacSha256(secret: string, payload: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(payload))
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('')
}

export async function verifyHmacSha256(secret: string, payload: string, signatureHex: string): Promise<boolean> {
  const expected = await signHmacSha256(secret, payload)
  return timingSafeEqualStr(expected, signatureHex)
}

/**
 * AES-256-GCM authenticated encryption with project/field AAD context.
 * Format: v1.<ivHex>.<cipherHex>
 */
export async function encryptField(masterKeyHex: string, plaintext: string, aad: string): Promise<string> {
  const keyBytes = hexToBytes(masterKeyHex)
  if (keyBytes.length !== 32) throw new Error('Master key must be 32 bytes (64 hex chars)')
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const iv = new Uint8Array(12)
  globalThis.crypto.getRandomValues(iv)
  const cipher = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
    key,
    enc.encode(plaintext)
  )
  return `v1.${bytesToHex(iv)}.${bytesToHex(new Uint8Array(cipher))}`
}

export async function decryptField(masterKeyHex: string, envelope: string, aad: string): Promise<string> {
  const parts = envelope.split('.')
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) {
    throw new Error('Invalid encrypted envelope')
  }
  const keyBytes = hexToBytes(masterKeyHex)
  if (keyBytes.length !== 32) throw new Error('Master key must be 32 bytes (64 hex chars)')
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt'])
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: hexToBytes(parts[1]), additionalData: enc.encode(aad) },
    key,
    hexToBytes(parts[2])
  )
  return dec.decode(plain)
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error('Invalid hex string')
  }
  const buf = new ArrayBuffer(hex.length / 2)
  const out = new Uint8Array(buf)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}
