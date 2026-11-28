import { getConfig } from '@/lib/config'
import { okJson, walkerRoute } from '@/lib/walkerHttp'
import { loadOffers } from '@/server/walkerOffers'

export const dynamic = 'force-dynamic'

/** P-23: offers an admin sent this walker that are still open. */
export async function GET(req: Request) {
  return walkerRoute(req, 'offers', async (s) => okJson(await loadOffers(s.userId, await getConfig())))
}
