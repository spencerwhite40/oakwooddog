import { boardQuery } from '@opc/core'
import { getConfig } from '@/lib/config'
import { failJson, okJson, walkerRoute } from '@/lib/walkerHttp'
import { boardList, meView } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/** W-03 board with filters. A walker who cannot claim yet sees why instead. */
export async function GET(req: Request) {
  return walkerRoute(req, 'board', async (s) => {
    const cfg = await getConfig()
    const q = boardQuery.parse(Object.fromEntries(new URL(req.url).searchParams))
    const me = await meView(s, cfg)
    if (me?.lockedReason) return failJson('FORBIDDEN', me.lockedReason)
    return okJson(await boardList(s, cfg, { ...q, favoritesOnly: q.favorites === '1' }))
  })
}
