import { createHash, timingSafeEqual } from 'node:crypto'
import { env } from '@/lib/env'
import { dispatchOutbox, queueLifecycleEmails } from '@/lib/notify'

export const dynamic = 'force-dynamic'

/** Bearer CRON_SECRET, compared in constant time. With no secret set the route refuses every call. */
function authorized(req: Request): boolean {
  const secret = env().CRON_SECRET
  if (!secret) return false
  const got = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1] ?? ''
  const a = createHash('sha256').update(got).digest()
  const b = createHash('sha256').update(secret).digest()
  return timingSafeEqual(a, b)
}

/**
 * Every few minutes (the host's cron): queue welcome and 24-hour intake reminders, then send what is due in the
 * notification outbox (WP-2.12).
 */
async function run(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  const queued = await queueLifecycleEmails()
  const dispatched = await dispatchOutbox({ limit: 100 })
  return Response.json({ ok: true, queued, dispatched })
}

export const GET = run
export const POST = run
