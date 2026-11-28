import { adminFromRequest } from '@/server/adminRoute'
import { yearEndCsv } from '@/server/adminPayoutsData'

export const dynamic = 'force-dynamic'

/** WP-6.8 year-end export: paid payouts per walker for one calendar year, with tax form status only. */
export async function GET(req: Request) {
  const s = await adminFromRequest()
  if (!s) return new Response('Admins only.', { status: 401 })
  const raw = new URL(req.url).searchParams.get('year') ?? ''
  const thisYear = new Date().getFullYear()
  const year = /^\d{4}$/.test(raw) && Number(raw) >= 2024 && Number(raw) <= thisYear ? Number(raw) : thisYear
  return new Response(await yearEndCsv(s.userId, year), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="oakwood-payouts-${year}.csv"`,
      'cache-control': 'private, no-store',
    },
  })
}
