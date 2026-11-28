import { dropoffBody } from '@opc/core'
import { rpc } from '@/lib/db'
import { walkStep, type ShiftCtx } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** W-07 wrap-up: a photo, a note and a rating for every dog. Completing the walk adds the pay line. */
export async function POST(req: Request, ctx: ShiftCtx) {
  return walkStep(req, ctx, 'dropoff', dropoffBody, async (c, id, b) => {
    const r = await rpc<{ pay_cents: number; distance_m: number; duration_s: number }>(c, 'submit_dropoff', [
      id,
      b.photoPath,
      b.note,
      JSON.stringify(b.ratings.map((x) => ({ dog_id: x.dogId, stars: x.stars, tags: x.tags, note: x.note }))),
    ])
    return r.ok ? { ok: true, data: { payCents: r.data.pay_cents, distanceM: r.data.distance_m, durationS: r.data.duration_s } } : r
  })
}
