import { cronResponse } from '@/lib/walkerCron'
import { runUnclaimedJob } from '@/lib/walkerJobs'

export const dynamic = 'force-dynamic'

/**
 * WP-3.16, every 5 minutes (E10): admin alert 6 hours before start, owner notice at 3 hours, and at 60 minutes
 * a system cancellation with a full credit and an admin task. Notices go through the outbox.
 */
async function handle(req: Request) {
  return cronResponse(req, 'unclaimed', () => runUnclaimedJob())
}

export const GET = handle
export const POST = handle
