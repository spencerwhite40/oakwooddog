import { z } from 'zod'
import { okJson, walkerRoute } from '@/lib/walkerHttp'
import { myShiftsList } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

const tab = z.enum(['upcoming', 'completed', 'cancelled']).catch('upcoming')

/** W-05 My shifts. */
export async function GET(req: Request) {
  return walkerRoute(req, 'shifts', async (s) => okJson(await myShiftsList(s, tab.parse(new URL(req.url).searchParams.get('tab') ?? undefined))))
}
