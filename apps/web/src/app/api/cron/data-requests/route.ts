import { runErasures } from '@/lib/privacy'
import { cronResponse } from '@/lib/walkerCron'

export const dynamic = 'force-dynamic'

/** WP-6.11, nightly: erase accounts whose 30-day wait has ended (unless held) and expire old export downloads. */
async function handle(req: Request) {
  return cronResponse(req, 'data-requests', async () => runErasures(new Date()))
}

export const GET = handle
export const POST = handle
