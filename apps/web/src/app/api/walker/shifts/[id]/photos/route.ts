import { withUser } from '@/lib/db'
import { underLimit } from '@/lib/rateLimit'
import { failJson, keyFileName, okJson, requireKey, shiftRoute, type ShiftCtx } from '@/lib/walkerHttp'
import { MAX_WALK_PHOTO_BYTES, photoType, saveWalkPhoto, walkPhotoPath } from '@/lib/walkServices'

export const dynamic = 'force-dynamic'

async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array()
  const reader = req.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.byteLength
  }
  return out
}

/**
 * WP-4.7 and WP-4.8 photos. The body is the image itself (the app compresses to 1600 px first). The
 * request key names the file, so a retried upload lands on the same path. Answers the path to send with
 * the halfway update or the drop-off.
 */
export async function POST(req: Request, ctx: ShiftCtx) {
  return shiftRoute(req, ctx, 'photos', async (s, id) => {
    const k = requireKey(req)
    if (!k.ok) return k.res
    if (!k.key) return failJson('INVALID_INPUT', 'Send a request key with the photo.')
    const st = await withUser(s.userId, async (c) => (await c.query(`select state from public.shifts where id = $1 and walker_id = $2`, [id, s.userId])).rows[0]?.state as string | undefined)
    if (!st) return failJson('FORBIDDEN', 'This is not your walk')
    if (!['claimed', 'arrived', 'walking', 'dropping_off'].includes(st)) return failJson('ILLEGAL_TRANSITION', 'Photos can be added only during the walk.')
    if (!(await underLimit('walker-photo', s.userId, 40, 3600))) return failJson('RATE_LIMITED', 'Too many photos. Wait a few minutes.')
    if (Number(req.headers.get('content-length') ?? 0) > MAX_WALK_PHOTO_BYTES) return failJson('INVALID_INPUT', 'Photos can be up to 8 MB.')
    const bytes = await readCapped(req, MAX_WALK_PHOTO_BYTES)
    if (!bytes) return failJson('INVALID_INPUT', 'Photos can be up to 8 MB.')
    if (!bytes.byteLength) return failJson('INVALID_INPUT', 'The photo is empty.')
    const ext = photoType(bytes)
    if (!ext) return failJson('INVALID_INPUT', 'Send a JPEG or PNG photo.')
    const path = walkPhotoPath(id, keyFileName(s.userId, k.key), ext)
    await saveWalkPhoto(path, bytes, ext === 'jpg' ? 'image/jpeg' : 'image/png')
    return okJson({ path }, 201)
  })
}
