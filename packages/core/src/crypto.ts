/**
 * AES-256-GCM for home access fields (D2). Server only: never import this in client code.
 * Format: v1:<keyId>:<nonce b64>:<ciphertext b64>:<tag b64>
 * Keys come from ACCESS_KEY (base64, 32 bytes). ACCESS_KEY_ID names it, and ACCESS_KEYS_OLD
 * ("id:base64,id:base64") lets old ciphertext decrypt after a rotation.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export type Keyring = { current: { id: string; key: Buffer }; old: Map<string, Buffer> }

function decodeKey(b64: string, label: string): Buffer {
  const key = Buffer.from(b64, 'base64')
  if (key.length !== 32) throw new Error(`${label} must be 32 bytes, base64 encoded`)
  return key
}

export function keyringFromEnv(env: Record<string, string | undefined> = process.env): Keyring {
  const raw = env.ACCESS_KEY
  if (!raw) throw new Error('ACCESS_KEY is not set')
  const id = env.ACCESS_KEY_ID || 'k1'
  const old = new Map<string, Buffer>()
  for (const pair of (env.ACCESS_KEYS_OLD ?? '').split(',').filter(Boolean)) {
    const [kid, b64] = pair.split(':')
    if (kid && b64) old.set(kid, decodeKey(b64, `ACCESS_KEYS_OLD ${kid}`))
  }
  return { current: { id, key: decodeKey(raw, 'ACCESS_KEY') }, old }
}

export function encrypt(plaintext: string, ring: Keyring): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', ring.current.key, nonce)
  const aad = Buffer.from(`v1:${ring.current.id}`)
  cipher.setAAD(aad)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', ring.current.id, nonce.toString('base64'), ct.toString('base64'), tag.toString('base64')].join(':')
}

export function decrypt(payload: string, ring: Keyring): string {
  const parts = payload.split(':')
  if (parts.length !== 5 || parts[0] !== 'v1') throw new Error('Unknown ciphertext format')
  const [, kid, n, c, t] = parts as [string, string, string, string, string]
  const key = kid === ring.current.id ? ring.current.key : ring.old.get(kid)
  if (!key) throw new Error(`No key for id ${kid}`)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(n, 'base64'))
  decipher.setAAD(Buffer.from(`v1:${kid}`))
  decipher.setAuthTag(Buffer.from(t, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(c, 'base64')), decipher.final()]).toString('utf8')
}

export function encryptOptional(v: string | null | undefined, ring: Keyring): string | null {
  return v == null || v === '' ? null : encrypt(v, ring)
}

export function decryptOptional(v: string | null | undefined, ring: Keyring): string | null {
  return v == null ? null : decrypt(v, ring)
}

/** Re-encrypt under the current key (rotation). */
export function rotate(payload: string, ring: Keyring): string {
  return encrypt(decrypt(payload, ring), ring)
}

export function generateKey(): string {
  return randomBytes(32).toString('base64')
}
