import { timingSafeEqual } from 'node:crypto'
import { recordRun } from '@/lib/cronJobs'
import { runBilling } from '@/server/billing'

/**
 * E7 Sunday billing job. Schedule it for Sunday 18:00 America/New_York; hourly also works, because each plan
 * waits for its own charge time, retries come due on their own, and a week is never billed twice.
 * Needs `Authorization: Bearer $CRON_SECRET`.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const got = Buffer.from(req.headers.get('authorization') ?? '')
  const want = Buffer.from(`Bearer ${secret}`)
  return got.length === want.length && timingSafeEqual(got, want)
}

async function handle(req: Request): Promise<Response> {
  if (!authorized(req)) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const run = await recordRun('billing', () => runBilling(new Date()))
  return Response.json({ ok: run.errors === 0, ...run })
}

export const GET = handle
export const POST = handle
