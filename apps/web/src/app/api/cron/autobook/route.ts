import { cronResponse } from '@/lib/walkerCron'
import { runAutoBookJob } from '@/lib/walkerJobs'

export const dynamic = 'force-dynamic'

/** WP-3.8: claim matching open shifts for walkers with auto-book on, through the same claim path as the board (E5). */
async function handle(req: Request) {
  return cronResponse(req, 'autobook', () => runAutoBookJob())
}

export const GET = handle
export const POST = handle
