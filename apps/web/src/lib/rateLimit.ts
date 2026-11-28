import 'server-only'
import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { withService } from './db'

/** The caller's IP as the edge reports it. Only a hash is stored. */
export async function clientIp(): Promise<string> {
  const h = await headers()
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown'
}

/** True when the caller is under the limit (and records this hit). Fails open if the database is down. */
export async function underLimit(bucket: string, key: string, max: number, windowSeconds: number): Promise<boolean> {
  const hash = createHash('sha256').update(`${bucket}:${key}`).digest('hex')
  try {
    return await withService(async (c) => (await c.query(`select public.rate_limit_hit($1, $2, $3, $4) ok`, [bucket, hash, max, windowSeconds])).rows[0].ok)
  } catch (e) {
    console.error('[rate-limit] check failed', (e as Error).message)
    return true
  }
}
