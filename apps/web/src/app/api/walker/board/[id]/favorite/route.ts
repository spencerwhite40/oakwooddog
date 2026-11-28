import { favoriteBody } from '@opc/core'
import { fromRpc, readBody, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { setFavorite } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/** W-03 star a walk on the board. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'favorite', async (s, id) => {
    const b = await readBody(req, favoriteBody)
    if (!b.ok) return b.res
    return fromRpc(await setFavorite(s, id, b.data.on))
  })
}
