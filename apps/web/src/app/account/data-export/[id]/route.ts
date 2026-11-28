import { getSession } from '@/lib/auth'
import { downloadExport } from '@/lib/privacy'
import { underLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * WP-6.11 export download. The link in the email holds only the request id: the file is built now, for the
 * signed-in owner of that request, so a forwarded link is useless to anyone else.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await getSession()
  if (!s || (s.role !== 'owner' && s.role !== 'walker')) return new Response('Sign in to download your data.', { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return new Response('Not found', { status: 404 })
  if (!(await underLimit('privacy-download', s.userId, 10, 3600))) return new Response('Too many downloads. Try again later.', { status: 429 })
  const data = await downloadExport(s.userId, id)
  if (!data) return new Response('This download is not ready, has expired, or is not yours.', { status: 404 })
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="oakwood-my-data.json"`,
      'cache-control': 'private, no-store',
    },
  })
}
