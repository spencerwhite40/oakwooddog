import { z } from 'zod'
import { getConfig } from '@/lib/config'
import { fromRpc, readBody, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { confirmOwnerNoShow } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/**
 * P-15: the walker waited 15 minutes at the door and no one came. Cancels the walk as an owner no-show,
 * charges the owner the no-show fee and pays the walker the cancellation bonus. Safe to repeat: the
 * second call finds the walk cancelled and changes nothing.
 */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'owner-no-show', async (s, id) => {
    const b = await readBody(req, z.object({ confirm: z.literal(true) }))
    if (!b.ok) return b.res
    return fromRpc(await confirmOwnerNoShow(s, id, await getConfig()))
  })
}
