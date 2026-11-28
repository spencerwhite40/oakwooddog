import { sniffType } from '@/lib/storage'
import { getSession } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { parseWalkPhotoPath, readWalkPhoto, verifyWalkPhotoLink } from '@/lib/walkPhotos'

export const dynamic = 'force-dynamic'

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })

/**
 * Serves a halfway or drop-off photo (P-09). Each request checks the session and that the path is a
 * walk_updates row the user can see under row-level security (the walk's owner, its walker, or admin), so a
 * guessed path gets a 404. The local fake also needs the short-lived signature from the page's link.
 */
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const path = (await ctx.params).path.join('/')
  if (!parseWalkPhotoPath(path)) return text(404, 'Not found')
  const s = await getSession()
  if (!s) return text(401, 'Sign in to see this photo.')
  const url = new URL(req.url)
  if (!verifyWalkPhotoLink(path, url.searchParams.get('e'), url.searchParams.get('s'))) return text(403, 'This link has expired. Reload the page.')
  const seen = await withUser(s.userId, async (c) => (await c.query(`select 1 from public.walk_updates where photo_path = $1 limit 1`, [path])).rows.length > 0)
  if (!seen) return text(404, 'Not found')
  const r = await readWalkPhoto(path)
  if (r.kind === 'missing') return text(404, 'Not found')
  if (r.kind === 'redirect') return Response.redirect(r.url, 302)
  const type = sniffType(r.bytes.subarray(0, 16)) ?? 'application/octet-stream'
  return new Response(r.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': type,
      'content-length': String(r.bytes.byteLength),
      'cache-control': 'private, max-age=60',
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
    },
  })
}
