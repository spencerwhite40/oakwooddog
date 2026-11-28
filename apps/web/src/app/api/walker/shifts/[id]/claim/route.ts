import { getConfig } from '@/lib/config'
import { underLimit } from '@/lib/rateLimit'
import { failJson, okJson, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { claim } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/** P-12 claim. A lost race answers 409 with the next best walks (P-30). */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'claim', async (s, id) => {
    if (!(await underLimit('walker-claim', s.userId, 30, 300))) return failJson('RATE_LIMITED', 'Slow down a little and try again.')
    const r = await claim(s, id, await getConfig())
    if (r.ok) return okJson(r.data)
    return failJson(r.code, r.message, r.lost)
  })
}
