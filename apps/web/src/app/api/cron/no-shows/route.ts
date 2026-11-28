import { cronResponse } from '@/lib/walkerCron'
import { runNoShowJob } from '@/lib/walkerJobs'

export const dynamic = 'force-dynamic'

/** WP-3.7, every 5 minutes (E6): a claimed walk with no arrival 15 minutes after start is a no-show. */
async function handle(req: Request) {
  return cronResponse(req, 'no-shows', () => runNoShowJob())
}

export const GET = handle
export const POST = handle
