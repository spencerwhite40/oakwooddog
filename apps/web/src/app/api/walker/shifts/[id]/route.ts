import { OWNER_WAIT_MINUTES } from '@opc/core'
import { getConfig } from '@/lib/config'
import { failJson, okJson, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { ownerNoShowTerms, shiftDetail } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/**
 * W-04 and W-06: one walk. An open walk shows its pay breakdown; the walker's own walk shows the home and
 * dogs. While the walker waits at the door (P-15), it also carries what a no-show would pay them.
 */
export async function GET(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'shift', async (s, id) => {
    const cfg = await getConfig()
    const d = await shiftDetail(s, id, cfg)
    if (!d) return failJson('NOT_FOUND', 'This walk is no longer available.')
    if (d.kind === 'mine' && d.state === 'arrived' && d.walk.arrivedAt) {
      const t = await ownerNoShowTerms(id, cfg)
      const waitEndsAt = new Date(new Date(d.walk.arrivedAt).getTime() + OWNER_WAIT_MINUTES * 60_000).toISOString()
      return okJson({ ...d, ownerNoShow: t ? { bonusCents: t.bonusCents, feePct: t.feePct, waitEndsAt } : null })
    }
    return okJson(d)
  })
}
