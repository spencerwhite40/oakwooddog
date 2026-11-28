import { cronResponse } from '@/lib/walkerCron'
import { runWeatherSweep } from '@/server/weatherHolds'

export const dynamic = 'force-dynamic'

/** G3, every 5 minutes: cancel and credit walks that came into an active hold after it was declared. */
async function handle(req: Request) {
  return cronResponse(req, 'weather', () => runWeatherSweep())
}

export const GET = handle
export const POST = handle
