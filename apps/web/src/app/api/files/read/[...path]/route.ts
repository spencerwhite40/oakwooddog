import { getSession } from '@/lib/auth'
import { fileStore, local, parseDogFilePath, sniffType, verifyRead } from '@/lib/storage'
import { canReadPath } from '@/server/files'

export const dynamic = 'force-dynamic'

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })

/**
 * Serves a dog photo or record (WP-2.4). Every request checks the session and that the path is a
 * dog_files row the user can see under row-level security, so a guessed path from another household
 * gets a 404. The local fake also needs the short-lived signature from the read URL; with Supabase
 * Storage this route hands out a fresh signed URL after the same check.
 */
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const path = (await ctx.params).path.join('/')
  if (!parseDogFilePath(path)) return text(404, 'Not found')
  const s = await getSession()
  if (!s) return text(401, 'Sign in to see this file.')
  const store = fileStore()
  const url = new URL(req.url)
  if (store.mode === 'local' && !verifyRead(path, url.searchParams.get('e'), url.searchParams.get('s'))) {
    return text(403, 'This link has expired. Reload the page.')
  }
  if (!(await canReadPath(s.userId, path))) return text(404, 'Not found')
  if (store.mode !== 'local') return Response.redirect(await store.readUrl(path), 302)
  const bytes = await local.read(path)
  if (!bytes) return text(404, 'Not found')
  const type = sniffType(bytes.subarray(0, 16)) ?? 'application/octet-stream'
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': type,
      'content-length': String(bytes.byteLength),
      'cache-control': 'private, max-age=60',
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
    },
  })
}
