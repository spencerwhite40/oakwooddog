import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { recordRun } from './cronJobs'
import { env } from './env'

/**
 * Cron routes accept only `Authorization: Bearer <CRON_SECRET>`. With no CRON_SECRET set every call is
 * refused, so a deployment that forgot the secret runs no jobs rather than open ones.
 */
export function cronAuthorized(req: Request): boolean {
  const secret = env().CRON_SECRET
  if (!secret) return false
  const got = req.headers.get('authorization') ?? ''
  const want = `Bearer ${secret}`
  // Compare digests so the comparison takes the same time whatever the lengths.
  const a = createHash('sha256').update(got).digest()
  const b = createHash('sha256').update(want).digest()
  return timingSafeEqual(a, b)
}

/**
 * Shared handler: check the token, run the job (recording its heartbeat for the admin Go-live page), answer
 * JSON. Errors are logged without detail to the caller.
 */
export async function cronResponse(req: Request, name: string, job: () => Promise<unknown>): Promise<Response> {
  if (!cronAuthorized(req)) return Response.json({ ok: false, code: 'UNAUTHENTICATED' }, { status: 401 })
  try {
    const result = await recordRun(name, job)
    return Response.json({ ok: true, job: name, result })
  } catch (e) {
    console.error(`[cron:${name}] failed`, (e as Error).message)
    return Response.json({ ok: false, code: 'INTERNAL' }, { status: 500 })
  }
}
