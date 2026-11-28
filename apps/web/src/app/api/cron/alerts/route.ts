import { runAlerts } from '@/lib/alerts'
import { getConfig } from '@/lib/config'
import { cronResponse } from '@/lib/walkerCron'

export const dynamic = 'force-dynamic'

/** WP-6.7, every 5 minutes: check each alert rule and email the admin alert address about anything new. */
async function handle(req: Request) {
  return cronResponse(req, 'alerts', async () => runAlerts(new Date(), await getConfig()))
}

export const GET = handle
export const POST = handle
