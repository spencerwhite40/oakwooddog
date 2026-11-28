import { ALLOWED_TYPES, MAX_UPLOAD_BYTES } from '@opc/core/schemas'
import { getSession } from '@/lib/auth'
import { fileStore, local, sniffType, verifyUploadToken } from '@/lib/storage'

export const dynamic = 'force-dynamic'

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })

/** Reads the body up to the limit, and stops as soon as it is over (so a huge upload is cut off early). */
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
 * The local fake's signed upload URL (WP-2.4). With Supabase Storage the browser uploads to Supabase
 * instead and this route answers 404. The token names one path, one owner, one kind and an expiry.
 */
export async function PUT(req: Request) {
  if (fileStore().mode !== 'local') return text(404, 'Not found')
  const token = verifyUploadToken(new URL(req.url).searchParams.get('token'))
  if (!token) return text(403, 'This upload link has expired. Try again.')
  const s = await getSession()
  if (!s || s.userId !== token.u) return text(401, 'Sign in again to upload.')
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_UPLOAD_BYTES) return text(413, 'Files can be up to 10 MB.')
  const bytes = await readCapped(req, MAX_UPLOAD_BYTES)
  if (!bytes) return text(413, 'Files can be up to 10 MB.')
  if (bytes.byteLength === 0) return text(400, 'The file is empty.')
  const type = sniffType(bytes.subarray(0, 16))
  if (!type || !ALLOWED_TYPES[token.k].includes(type)) return text(415, 'That file type is not accepted.')
  try {
    await local.write(token.p, bytes)
  } catch {
    return text(409, 'This upload link was already used.')
  }
  return text(201, 'Uploaded')
}
