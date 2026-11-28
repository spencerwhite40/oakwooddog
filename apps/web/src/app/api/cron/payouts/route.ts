import { getConfig } from '@/lib/config'
import { runPayouts } from '@/lib/payouts'
import { cronResponse } from '@/lib/walkerCron'

export const dynamic = 'force-dynamic'

/** WP-6.2, hourly: build last week's payouts once it is Monday 09:00 local, then send every approved payout that is due. */
async function handle(req: Request) {
  return cronResponse(req, 'payouts', async () => runPayouts(new Date(), await getConfig()))
}

export const GET = handle
export const POST = handle
