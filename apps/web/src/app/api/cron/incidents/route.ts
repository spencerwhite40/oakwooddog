import { cronResponse } from '@/lib/walkerCron'
import { runIncidentEscalation } from '@/server/incidents'

export const dynamic = 'force-dynamic'

/** G2, every minute: urgent and emergency reports not acknowledged within incidents.ackMinutes text the on-call phone. */
async function handle(req: Request) {
  return cronResponse(req, 'incidents', () => runIncidentEscalation())
}

export const GET = handle
export const POST = handle
