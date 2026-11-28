import { pointsBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** WP-4.5 location batches, up to 500 points. Points from before arrival are dropped by the server too. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'points', pointsBody, (c, id, b) => rpc(c, 'post_location_points', [id, JSON.stringify(b.points)]))
}
