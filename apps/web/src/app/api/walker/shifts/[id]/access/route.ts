import { rpc, withUser } from '@/lib/db'
import { underLimit } from '@/lib/rateLimit'
import { failJson, okJson, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { revealAccessFor } from '@/lib/walkServices'

export const dynamic = 'force-dynamic'

const ipOf = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || null

/**
 * WP-4.3 home access. Shown from claim until 24 hours after the walk; each reveal is logged by field name.
 * The answer is never cached and its values are never logged. POST, so a link preview cannot reveal it.
 */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'access', async (s, id) => {
    if (!(await underLimit('walker-access', `${s.userId}:${id}`, 20, 3600))) return failJson('RATE_LIMITED', 'Too many tries. Call the office if you are stuck at the door.')
    const r = await revealAccessFor(s.userId, id, ipOf(req))
    if (!r.ok) return failJson(r.code, r.message)
    const d = await withUser(s.userId, (c) => rpc<{ access_notes: Record<string, string | null> | null }>(c, 'walker_shift_detail', [id]))
    return okJson({ method: r.data.method, values: r.data.values, notes: d.ok ? d.data.access_notes : null })
  })
}
