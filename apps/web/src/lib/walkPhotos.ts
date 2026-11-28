import 'server-only'
import { readFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { env } from './env'
import { READ_URL_TTL_S, localUploadRoot, signRead, verifyRead } from './storage'

/**
 * Walk photos (halfway and drop-off, W-07) for the owner's report and live view (O-04, O-05, P-09).
 * The walker app uploads to the private `walk-photos` bucket at `<shift id>/<file>`. Two adapters:
 * - Supabase Storage when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set: a short signed URL, made only
 *   after /api/walk-photos has checked the viewer can see that walk_updates row under row-level security.
 * - A local fake under `.local-stack/uploads/walk-photos/` for development and tests.
 * Pages always link to /api/walk-photos/<path>, so the check runs on every view.
 */

export const WALK_PHOTOS_BUCKET = 'walk-photos'
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PATH_RE = new RegExp(`^(${UUID})/([A-Za-z0-9_-]{1,80})\\.(jpg|jpeg|png|heic)$`)

export function parseWalkPhotoPath(path: string): { shiftId: string; name: string; ext: string } | null {
  const m = PATH_RE.exec(path)
  return m ? { shiftId: m[1]!, name: m[2]!, ext: m[3]! } : null
}

const local = () => env().APP_ENV !== 'production' && !(env().SUPABASE_URL && env().SUPABASE_SERVICE_ROLE_KEY)

/** The link a page shows. With the local fake it carries a short-lived signature, like dog files. */
export function walkPhotoUrl(path: string, now = Date.now()): string | null {
  if (!parseWalkPhotoPath(path)) return null
  if (!local()) return `/api/walk-photos/${path}`
  const exp = now + READ_URL_TTL_S * 1000
  return `/api/walk-photos/${path}?e=${exp}&s=${signRead(`walk:${path}`, exp)}`
}

export function verifyWalkPhotoLink(path: string, e: string | null, s: string | null, now = Date.now()): boolean {
  return !local() || verifyRead(`walk:${path}`, e, s, now)
}

export function localWalkPhotoFile(path: string): string {
  if (!parseWalkPhotoPath(path)) throw new Error('bad walk photo path')
  const root = resolve(/*turbopackIgnore: true*/ localUploadRoot(), WALK_PHOTOS_BUCKET)
  const full = resolve(/*turbopackIgnore: true*/ root, path)
  if (!full.startsWith(root + sep)) throw new Error('bad walk photo path')
  return full
}

export type WalkPhotoRead = { kind: 'redirect'; url: string } | { kind: 'bytes'; bytes: Uint8Array } | { kind: 'missing' }

/** After the caller checked access: a signed Supabase URL, or the local file's bytes. */
export async function readWalkPhoto(path: string): Promise<WalkPhotoRead> {
  if (!parseWalkPhotoPath(path)) return { kind: 'missing' }
  const e = env()
  if (e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY) {
    const client = createClient(e.SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await client.storage.from(WALK_PHOTOS_BUCKET).createSignedUrl(path, READ_URL_TTL_S)
    return error || !data ? { kind: 'missing' } : { kind: 'redirect', url: data.signedUrl }
  }
  if (e.APP_ENV === 'production') return { kind: 'missing' }
  try {
    return { kind: 'bytes', bytes: new Uint8Array(await readFile(localWalkPhotoFile(path))) }
  } catch {
    return { kind: 'missing' }
  }
}

/** For tests and the dev seed: where the local fake keeps a photo. */
export const localWalkPhotoDir = () => join(/*turbopackIgnore: true*/ localUploadRoot(), WALK_PHOTOS_BUCKET)
