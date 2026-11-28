import { getConfig } from '@/lib/config'
import { adminFromRequest } from '@/server/adminRoute'
import { payoutsCsv, pickPeriod } from '@/server/adminPayoutsData'

export const dynamic = 'force-dynamic'

/** D-09 "export for accounting": one pay week's payouts as CSV. */
export async function GET(req: Request) {
  const s = await adminFromRequest()
  if (!s) return new Response('Admins only.', { status: 401 })
  const cfg = await getConfig()
  const period = pickPeriod(new URL(req.url).searchParams.get('period') ?? undefined, new Date(), cfg.timezone)
  return new Response(await payoutsCsv(s.userId, period), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="oakwood-payouts-${period}.csv"`,
      'cache-control': 'private, no-store',
    },
  })
}
