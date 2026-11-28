import { rpc, withUser } from '@/lib/db'
import { failJson, fromRpc, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-17 demo: mark a demo walk arrived without being there. Real accounts get a 404, as if it did not exist. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'simulate-arrival', async (s, id) => {
    if (!s.demo) return failJson('NOT_FOUND', 'Not found')
    return fromRpc(await withUser(s.userId, (c) => rpc(c, 'demo_simulate_arrival', [id])))
  })
}
