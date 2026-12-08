import { cronAuthorized } from '@/lib/walkerCron'
import { cronJob, recordRun } from '@/lib/cronJobs'

export const dynamic = 'force-dynamic'

/**
 * Every few minutes (the host's cron): queue welcome and 24-hour intake reminders, then send what is due in the
 * notification outbox (WP-2.12). Needs `Authorization: Bearer $CRON_SECRET`.
 */
async function run(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  const result = (await recordRun('notifications', () => cronJob('notifications')!.run(new Date()))) as object
  return Response.json({ ok: true, ...result })
}

export const GET = run
export const POST = run
