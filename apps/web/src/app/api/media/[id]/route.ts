import { getSession } from '@/lib/auth'
import { photoBytes } from '@/server/siteMedia'

/** A site photo. Published photos are public and cache for a year (the URL changes with each upload). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let photo = await photoBytes(id, { admin: false }).catch(() => null)
  let isPublic = true
  if (!photo) {
    const s = await getSession().catch(() => null)
    if (s?.role === 'admin') {
      photo = await photoBytes(id, { admin: true }).catch(() => null)
      isPublic = false
    }
  }
  if (!photo) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  return new Response(new Uint8Array(photo.bytes), {
    headers: {
      'content-type': photo.mime,
      'content-length': String(photo.bytes.length),
      'cache-control': isPublic && new URL(req.url).searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'private, max-age=60',
      'x-content-type-options': 'nosniff',
    },
  })
}
