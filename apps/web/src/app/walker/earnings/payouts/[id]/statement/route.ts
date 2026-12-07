import { getSession, takesWalks } from '@/lib/auth'
import { loadStatement, statementCsv } from '@/lib/walkerStatements'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** WP-6.3 statement download (CSV). The session is checked here, since a route skips the layout. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await getSession()
  if (!s || !takesWalks(s)) return new Response('Sign in as a walker to download statements.', { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return new Response('Not found', { status: 404 })
  const st = await loadStatement(s.userId, id)
  if (!st) return new Response('Not found', { status: 404 })
  return new Response(statementCsv(st), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="oakwood-payout-${st.periodStart}.csv"`,
      'cache-control': 'private, no-store',
    },
  })
}
