import { getSession } from '@/lib/auth'
import { visitIcs } from '@/server/calendar'

export const dynamic = 'force-dynamic'

/** One visit as an .ics file: opens in Apple Calendar, Outlook or whatever the phone uses. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession()
  if (!s) return new Response('Sign in first', { status: 401 })
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Not found', { status: 404 })
  const ics = await visitIcs(s.userId, s.role, id)
  if (!ics) return new Response('Not found', { status: 404 })
  return new Response(ics, {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="oakwood-visit.ics"`, 'cache-control': 'no-store' },
  })
}
