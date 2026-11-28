import { z } from 'zod'
import { underLimit } from '@/lib/rateLimit'
import { failJson, fromRpc, readBody, requireKey, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { respondOffer } from '@/server/walkerOffers'

export const dynamic = 'force-dynamic'

const body = z.object({ action: z.enum(['accept', 'decline']) })

/** P-23: accept (claims the walk, pay locks now) or decline an offer. An expired offer answers OFFER_EXPIRED. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'offer', async (s, offerId) => {
    if (!(await underLimit('walker-offer', s.userId, 30, 300))) return failJson('RATE_LIMITED', 'Slow down a little and try again.')
    const k = requireKey(req)
    if (!k.ok) return k.res
    const b = await readBody(req, body)
    if (!b.ok) return b.res
    return fromRpc(await respondOffer(s.userId, offerId, b.data.action, k.key))
  })
}
