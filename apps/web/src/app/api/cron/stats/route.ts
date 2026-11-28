import { getConfig } from '@/lib/config'
import { fillWalkerStats } from '@/lib/walkerMetrics'
import { cronResponse } from '@/lib/walkerCron'

export const dynamic = 'force-dynamic'

/** WP-6.4, nightly: roll yesterday's walker metrics into walker_stats_daily. */
async function handle(req: Request) {
  return cronResponse(req, 'stats', async () => fillWalkerStats(new Date(), await getConfig()))
}

export const GET = handle
export const POST = handle
