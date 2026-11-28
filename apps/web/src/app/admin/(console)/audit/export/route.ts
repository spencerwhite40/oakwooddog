import { requireAdmin } from '@/lib/auth'
import { auditCsv, parseAuditFilters, searchAudit } from '@/server/adminAuditData'

export const dynamic = 'force-dynamic'

/** D-16 CSV export of the filtered audit log (up to 5,000 rows, newest first). Admins only. */
export async function GET(req: Request) {
  const s = await requireAdmin()
  const url = new URL(req.url)
  const f = parseAuditFilters(Object.fromEntries(url.searchParams))
  const rows = await searchAudit(s.userId, f, 5000)
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  return new Response(auditCsv(rows), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="audit-${day}.csv"`,
      'cache-control': 'no-store',
    },
  })
}
