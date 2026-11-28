import { arriveBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-06 Arrived. The server checks the phone is near the home unless it is a manual arrival (flagged). */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'arrive', arriveBody, (c, id, b) => rpc(c, 'mark_arrived', [id, b.lat ?? null, b.lng ?? null, b.manual]))
}
