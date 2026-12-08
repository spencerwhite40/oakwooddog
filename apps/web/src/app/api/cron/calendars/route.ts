import { cronResponse } from '@/lib/walkerCron'
import { syncExternalCalendars } from '@/server/calendar'

export const dynamic = 'force-dynamic'

/** Every 15 minutes: refresh the busy times from walkers' own calendars. */
async function handle(req: Request) {
  return cronResponse(req, 'calendars', () => syncExternalCalendars())
}

export const GET = handle
export const POST = handle
