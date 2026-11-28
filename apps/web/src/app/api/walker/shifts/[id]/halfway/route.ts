import { halfwayBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** WP-4.7 halfway update: a photo of this walk and a note, both required. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'halfway', halfwayBody, (c, id, b) => rpc(c, 'submit_halfway', [id, b.photoPath, b.note]))
}
