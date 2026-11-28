import { routeBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-06: pick a suggested loop or "my own route". Changeable until the walk starts. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'route-choice', routeBody, (c, id, b) =>
    'own' in b ? rpc(c, 'choose_route', [id, null, true]) : rpc(c, 'choose_route', [id, b.routeOptionId, false]),
  )
}
