import { getConfig } from '@/lib/config'
import { adminFromRequest } from '@/server/adminRoute'
import { earningsCsv, loadMargin, marginCsv, pickRange } from '@/server/adminReportsData'

export const dynamic = 'force-dynamic'

/** D-15 export: the margin report for a date range as CSV. */
export async function GET(req: Request) {
  const s = await adminFromRequest()
  if (!s) return new Response('Admins only.', { status: 401 })
  const cfg = await getConfig()
  const u = new URL(req.url).searchParams
  const range = pickRange(
    u.get('from') ?? undefined,
    u.get('to') ?? undefined,
    new Date(),
    cfg.timezone,
  )
  const m = await loadMargin(s.userId, range, cfg)
  const solo = cfg.solo.enabled
  return new Response(solo ? earningsCsv(m, cfg.timezone) : marginCsv(m, cfg.timezone), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="oakwood-${solo ? 'earnings' : 'margin'}-${range.from}-to-${range.to}.csv"`,
      'cache-control': 'private, no-store',
    },
  })
}
