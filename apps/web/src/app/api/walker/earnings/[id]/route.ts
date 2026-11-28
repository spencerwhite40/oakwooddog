import { getConfig } from '@/lib/config'
import { failJson, okJson, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { loadPayDetail } from '@/lib/walkerEarnings'

export const dynamic = 'force-dynamic'

/** W-10 one walk's pay: the rate, the minutes, any adjustment and any deduction. */
export async function GET(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'pay-detail', async (s, id) => {
    const d = await loadPayDetail(s.userId, id, await getConfig())
    return d ? okJson(d) : failJson('NOT_FOUND', 'We could not find pay for this walk.')
  })
}
