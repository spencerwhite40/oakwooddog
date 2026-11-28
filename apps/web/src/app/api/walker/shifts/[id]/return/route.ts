import { z } from 'zod'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-06 Heading home: back at the door, on to drop-off. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'return', z.object({}), (c, id) => rpc(c, 'mark_returned', [id]))
}
