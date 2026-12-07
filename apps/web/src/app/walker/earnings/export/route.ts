import { getSession, takesWalks } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { earningsCsv } from '@/lib/walkerEarnings'

export const dynamic = 'force-dynamic'

/** W-09 export: the walker's own lines for one year as CSV. The session is checked here, since a route skips the layout. */
export async function GET(req: Request) {
  const s = await getSession()
  if (!s || !takesWalks(s)) return new Response('Sign in as a walker to download earnings.', { status: 401 })
  const cfg = await getConfig()
  const raw = new URL(req.url).searchParams.get('year') ?? ''
  const now = new Date().getFullYear()
  const year = /^\d{4}$/.test(raw) && Number(raw) >= 2024 && Number(raw) <= now + 1 ? Number(raw) : now
  const csv = await earningsCsv(s.userId, year, cfg)
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="oakwood-earnings-${year}.csv"`,
      'cache-control': 'private, no-store',
    },
  })
}
