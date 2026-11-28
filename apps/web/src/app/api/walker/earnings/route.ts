import { getConfig } from '@/lib/config'
import { okJson, walkerRoute } from '@/lib/walkerHttp'
import { earningsView } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/** W-09 earnings for a week (?week=YYYY-MM-DD, any day in it). */
export async function GET(req: Request) {
  return walkerRoute(req, 'earnings', async (s) => {
    const w = new URL(req.url).searchParams.get('week')
    return okJson(await earningsView(s, w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? w : undefined, await getConfig()))
  })
}
