import { feedIcs } from '@/server/calendar'

export const dynamic = 'force-dynamic'

/** The private calendar feed calendar apps subscribe to. The token is the only key, so it is long and random. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const ics = await feedIcs(token.replace(/\.ics$/i, ''))
  if (!ics) return new Response('Not found', { status: 404 })
  return new Response(ics, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="oakwood-pet-care.ics"',
      'cache-control': 'private, max-age=300',
      'x-robots-tag': 'noindex',
    },
  })
}
