import 'server-only'
import pg from 'pg'
import { env } from './env'

/**
 * One Postgres pool for the server. Reads and writes run inside a transaction that takes the caller's
 * Supabase role and JWT claims, so row-level security applies exactly as it would from the browser.
 * The service role is for system work only (webhooks, cron, the meet-and-greet form).
 */
let pool: pg.Pool | undefined
export function db(): pg.Pool {
  if (!pool) {
    const url = env().DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')
    pool = new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 10_000 })
  }
  return pool
}

export type Tx = pg.PoolClient

async function run<T>(role: string, claims: Record<string, unknown>, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db().connect()
  try {
    await c.query('begin')
    await c.query(`select set_config('role', $1, true), set_config('request.jwt.claims', $2, true)`, [role, JSON.stringify(claims)])
    const out = await fn(c)
    await c.query('commit')
    return out
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}

export const withUser = <T>(uid: string, fn: (c: Tx) => Promise<T>) =>
  run('authenticated', { sub: uid, role: 'authenticated' }, fn)
export const withAnon = <T>(fn: (c: Tx) => Promise<T>) => run('anon', { role: 'anon' }, fn)
export const withService = <T>(fn: (c: Tx) => Promise<T>) => run('service_role', { role: 'service_role' }, fn)

/** Shape returned by the SQL functions in 0010. */
export type RpcResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; code: string; message: string }

export async function rpc<T = Record<string, unknown>>(c: Tx, fn: string, args: unknown[] = []): Promise<RpcResult<T>> {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('bad function name')
  const ph = args.map((_, i) => `$${i + 1}`).join(', ')
  return (await c.query(`select public.${fn}(${ph}) as r`, args)).rows[0].r
}
