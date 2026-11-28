import { startBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-06 Start walk. A route (a loop or "my own route") must be chosen first. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'start', startBody, async (c, id, b) => {
    const sh = (await c.query(`select route_option_id, own_route from public.shifts where id = $1`, [id])).rows[0]
    if (sh && !sh.route_option_id && !sh.own_route) return { ok: false, code: 'ROUTE_REQUIRED', message: 'Pick a route before you start.' }
    return rpc(c, 'mark_walk_started', [id, b.manual])
  })
}
