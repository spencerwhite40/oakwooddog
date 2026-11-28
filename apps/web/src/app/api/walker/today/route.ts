import { getConfig } from '@/lib/config'
import { okJson, walkerRoute } from '@/lib/walkerHttp'
import { todayView } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/** W-02 Today. */
export async function GET(req: Request) {
  return walkerRoute(req, 'today', async (s) => okJson(await todayView(s, await getConfig())))
}
