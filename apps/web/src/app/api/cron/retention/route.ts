import { runRetention } from '@/lib/retention'
import { cronResponse } from '@/lib/walkerCron'

export const dynamic = 'force-dynamic'

/** WP-6.9, nightly: delete old route points, chat and access reveals, and clear old route lines (retention in config). */
async function handle(req: Request) {
  return cronResponse(req, 'retention', async () => runRetention(new Date()))
}

export const GET = handle
export const POST = handle
