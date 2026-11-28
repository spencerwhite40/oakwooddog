import { getConfig } from '@/lib/config'
import { fromRpc, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { routesForShift } from '@/lib/walkServices'

export const dynamic = 'force-dynamic'

/** W-06 route choice: the household's three cached loops, built once on first ask. */
export async function GET(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'routes', async (s, id) => fromRpc(await routesForShift(s.userId, id, await getConfig())))
}
