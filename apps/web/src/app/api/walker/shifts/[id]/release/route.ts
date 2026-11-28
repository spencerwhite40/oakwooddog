import { releaseBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-05 release, with the reason. The penalty rules live in release_shift. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'release', releaseBody, (c, id, b) => rpc(c, 'release_shift', [id, b.reason]))
}
