import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { DogFileKind } from '@opc/core/schemas'
import { env } from './env'

/**
 * Dog photos and vaccine records (WP-2.4). Two adapters with one shape:
 * - Supabase Storage, private bucket `dog-files`, when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set.
 *   The browser uploads straight to a signed upload URL; reads use signed URLs that last a few minutes.
 * - A local fake under `.local-stack/uploads/` (gitignored) for development and tests. Uploads go to
 *   /api/files/upload with a signed token; reads go through /api/files/read, which checks the session
 *   and ownership on every request.
 * Paths are always `<household id>/<dog id>/<file id>.<ext>`, so the household is part of the path and
 * the storage policies in 0008 can check it. The app still checks ownership itself before any read.
 */

export const DOG_FILES_BUCKET = 'dog-files'
export const READ_URL_TTL_S = 300
export const UPLOAD_URL_TTL_S = 600

export type UploadTarget = { url: string; method: 'PUT'; headers: Record<string, string> }
export type StoredObject = { size: number; contentType: string | null }
export type UploadMeta = { userId: string; kind: DogFileKind; contentType: string }

export interface FileStore {
  mode: 'supabase' | 'local'
  createUpload(path: string, meta: UploadMeta): Promise<UploadTarget>
  stat(path: string): Promise<StoredObject | null>
  readUrl(path: string): Promise<string>
  remove(paths: string[]): Promise<void>
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PATH_RE = new RegExp(`^(${UUID})/(${UUID})/(${UUID})\\.(jpg|png|heic|heif|pdf)$`)

/** A well-formed dog file path, split into its parts, or null. Nothing else is ever stored or read. */
export function parseDogFilePath(path: string): { householdId: string; dogId: string; fileId: string; ext: string } | null {
  const m = PATH_RE.exec(path)
  return m ? { householdId: m[1]!, dogId: m[2]!, fileId: m[3]!, ext: m[4]! } : null
}

/** The real type of a file from its first bytes. The browser's word for it is never trusted. */
export function sniffType(b: Uint8Array): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png'
  if (b.length >= 5 && [0x25, 0x50, 0x44, 0x46, 0x2d].every((v, i) => b[i] === v)) return 'application/pdf'
  if (b.length >= 12 && String.fromCharCode(...b.slice(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...b.slice(8, 12))
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return 'image/heic'
    if (['mif1', 'msf1'].includes(brand)) return 'image/heif'
  }
  return null
}

// ---------- signing (local fake) ----------

function secret() {
  return env().SESSION_SECRET ?? 'dev-only-secret-not-for-production-use-000'
}
const sign = (s: string) => createHmac('sha256', secret()).update(s).digest('base64url')
function safeEqual(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export type UploadToken = { p: string; u: string; k: DogFileKind; t: string; e: number }

export function signUploadToken(t: UploadToken): string {
  const body = Buffer.from(JSON.stringify(t)).toString('base64url')
  return `${body}.${sign(`up:${body}`)}`
}

export function verifyUploadToken(token: string | null, now = Date.now()): UploadToken | null {
  if (!token) return null
  const [body, sig] = token.split('.')
  if (!body || !sig || !safeEqual(sig, sign(`up:${body}`))) return null
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as UploadToken
    return t.e > now && parseDogFilePath(t.p) ? t : null
  } catch {
    return null
  }
}

export function signRead(path: string, exp: number) {
  return sign(`read:${path}:${exp}`)
}
export function verifyRead(path: string, exp: string | null, sig: string | null, now = Date.now()): boolean {
  const e = Number(exp)
  return Boolean(sig) && Number.isFinite(e) && e > now && safeEqual(sig!, signRead(path, e))
}

// ---------- local fake ----------

function repoRoot(): string {
  let dir = process.cwd() // runtime lookup only; the build does not trace these paths
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(/*turbopackIgnore: true*/ dir, 'pnpm-workspace.yaml'))) return dir
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  return process.cwd()
}

export function localUploadRoot(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.LOCAL_UPLOAD_DIR ?? join(/*turbopackIgnore: true*/ repoRoot(), '.local-stack', 'uploads'))
}

function localFile(path: string): string {
  if (!parseDogFilePath(path)) throw new Error('bad file path')
  const root = localUploadRoot()
  const full = resolve(/*turbopackIgnore: true*/ root, path)
  if (!full.startsWith(root + sep)) throw new Error('bad file path')
  return full
}

export const local = {
  async write(path: string, bytes: Uint8Array) {
    const f = localFile(path)
    await mkdir(dirname(f), { recursive: true })
    await writeFile(f, bytes, { flag: 'wx' })
  },
  async read(path: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(localFile(path)))
    } catch {
      return null
    }
  },
}

class LocalStore implements FileStore {
  mode = 'local' as const
  async createUpload(path: string, meta: UploadMeta): Promise<UploadTarget> {
    const token = signUploadToken({ p: path, u: meta.userId, k: meta.kind, t: meta.contentType, e: Date.now() + UPLOAD_URL_TTL_S * 1000 })
    return { url: `/api/files/upload?token=${encodeURIComponent(token)}`, method: 'PUT', headers: { 'content-type': meta.contentType } }
  }
  async stat(path: string): Promise<StoredObject | null> {
    try {
      const s = await stat(localFile(path))
      const head = (await local.read(path))?.slice(0, 16) ?? new Uint8Array()
      return { size: s.size, contentType: sniffType(head) }
    } catch {
      return null
    }
  }
  async readUrl(path: string): Promise<string> {
    const exp = Date.now() + READ_URL_TTL_S * 1000
    return `/api/files/read/${path}?e=${exp}&s=${signRead(path, exp)}`
  }
  async remove(paths: string[]) {
    for (const p of paths) await rm(localFile(p), { force: true })
  }
}

// ---------- Supabase Storage ----------

class SupabaseStore implements FileStore {
  mode = 'supabase' as const
  constructor(private client: SupabaseClient) {}
  private bucket() {
    return this.client.storage.from(DOG_FILES_BUCKET)
  }
  async createUpload(path: string, meta: UploadMeta): Promise<UploadTarget> {
    const { data, error } = await this.bucket().createSignedUploadUrl(path)
    if (error || !data) throw new Error(`signed upload failed: ${error?.message ?? 'no data'}`)
    return { url: data.signedUrl, method: 'PUT', headers: { 'content-type': meta.contentType, 'x-upsert': 'false' } }
  }
  async stat(path: string): Promise<StoredObject | null> {
    const slash = path.lastIndexOf('/')
    const { data, error } = await this.bucket().list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 1 })
    const item = error ? undefined : data?.find((o) => o.name === path.slice(slash + 1))
    if (!item) return null
    const md = (item.metadata ?? {}) as { size?: number; mimetype?: string }
    return { size: Number(md.size ?? 0), contentType: md.mimetype ?? null }
  }
  async readUrl(path: string): Promise<string> {
    const { data, error } = await this.bucket().createSignedUrl(path, READ_URL_TTL_S)
    if (error || !data) throw new Error(`signed read failed: ${error?.message ?? 'no data'}`)
    return data.signedUrl
  }
  async remove(paths: string[]) {
    if (paths.length) await this.bucket().remove(paths)
  }
}

let cached: FileStore | undefined

/**
 * The store for this server. The service role key signs URLs only after the app has checked that the
 * file belongs to the signed-in owner (see server/files.ts); it is never sent to the browser.
 */
export function fileStore(fetcher?: typeof fetch): FileStore {
  if (cached && !fetcher) return cached
  const e = env()
  let store: FileStore
  if (e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY) {
    store = new SupabaseStore(
      createClient(e.SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        ...(fetcher ? { global: { fetch: fetcher } } : {}),
      }),
    )
  } else {
    if (e.APP_ENV === 'production') throw new Error('File storage needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in production')
    store = new LocalStore()
  }
  if (!fetcher) cached = store
  return store
}

/** For tests. */
export function resetFileStore() {
  cached = undefined
}
