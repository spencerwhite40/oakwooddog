import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.4.5.6' }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

const uploads = mkdtempSync(join(tmpdir(), 'opc-files-'))
process.env.DEV_AUTH = '1'
process.env.LOCAL_UPLOAD_DIR = uploads

const { db } = await import('@/lib/db')
const { resetEnv } = await import('@/lib/env')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const storage = await import('@/lib/storage')
const { requestUpload, confirmUpload, deleteDogFile, listFilesFor, canReadPath } = await import('@/server/files')
const { loadIntake } = await import('@/server/intake')
const uploadRoute = await import('@/app/api/files/upload/route')
const readRoute = await import('@/app/api/files/read/[...path]/route')
const { MAX_UPLOAD_BYTES } = await import('@opc/core/schemas')

const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows
let n = 0
async function ownerWithDog() {
  const email = `files-${++n}-${Date.now()}@example.test`
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"role":"owner"}') returning id`, [email]))[0].id as string
  const hh = (await q(`select id from public.households where owner_id = $1`, [id]))[0].id as string
  const dog = (await q(`insert into public.dogs (household_id, name, weight_lb) values ($1, 'Biscuit', 20) returning id`, [hh]))[0].id as string
  return { id, hh, dog }
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52])
const PDF = new TextEncoder().encode('%PDF-1.4\n%fake record\n')
const HEIC = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0])
const GIF = new TextEncoder().encode('GIF89a fake')

const as = (uid: string | null) => {
  jar.clear()
  if (uid) jar.set(DEV_COOKIE, signDev(uid))
}
const put = (url: string, body: Uint8Array, headers: Record<string, string> = {}) =>
  uploadRoute.PUT(new Request(new URL(url, 'http://localhost'), { method: 'PUT', body: body as unknown as BodyInit, headers }))
const get = (url: string) => {
  const u = new URL(url, 'http://localhost')
  const path = u.pathname.replace('/api/files/read/', '').split('/')
  return readRoute.GET(new Request(u), { params: Promise.resolve({ path }) })
}

/** The browser's three steps: ask for a target, PUT the bytes, confirm. */
async function upload(o: { id: string; dog: string }, kind: 'photo' | 'vaccine_record', bytes: Uint8Array, contentType: string, replaceId?: string) {
  const r = await requestUpload(o.id, { dogId: o.dog, kind, contentType, size: bytes.byteLength, replaceId })
  if (!r.ok) throw new Error(r.message)
  as(o.id)
  const res = await put(r.data.upload.url, bytes, r.data.upload.headers)
  expect(res.status).toBe(201)
  const c = await confirmUpload(o.id, { dogId: o.dog, kind, path: r.data.path, replaceId })
  if (!c.ok) throw new Error(c.message)
  return { ...c.data, path: r.data.path }
}

beforeAll(() => {
  delete process.env.SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  resetEnv()
  storage.resetFileStore()
})

describe('photos and records (WP-2.4)', () => {
  it('uploads photos and a PDF record into the household folder, and counts photos for step 3', async () => {
    const o = await ownerWithDog()
    const a = await upload(o, 'photo', JPEG, 'image/jpeg')
    expect(a.path.startsWith(`${o.hh}/${o.dog}/`)).toBe(true)
    expect(existsSync(join(uploads, a.path))).toBe(true)
    await upload(o, 'photo', PNG, 'image/png')
    expect(a.progress.completed).not.toContain(3)
    const c = await upload(o, 'photo', HEIC, 'image/heic')
    expect(c.progress.completed).toContain(3)
    await upload(o, 'vaccine_record', PDF, 'application/pdf')

    const files = await listFilesFor(o.id, [o.dog])
    expect(files.map((f) => f.kind)).toEqual(['photo', 'photo', 'photo', 'vaccine_record'])
    expect(files[3]!.isPdf).toBe(true)
    as(o.id)
    const res = await get(files[0]!.url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG)
    expect((await get(files[3]!.url)).headers.get('content-type')).toBe('application/pdf')
  })

  it('enforces file types and the 10 MB limit, in the request and on the server', async () => {
    const o = await ownerWithDog()
    expect(await requestUpload(o.id, { dogId: o.dog, kind: 'photo', contentType: 'image/gif', size: 100 })).toMatchObject({ ok: false, code: 'BAD_TYPE' })
    expect(await requestUpload(o.id, { dogId: o.dog, kind: 'photo', contentType: 'application/pdf', size: 100 })).toMatchObject({ ok: false, code: 'BAD_TYPE' })
    expect(await requestUpload(o.id, { dogId: o.dog, kind: 'photo', contentType: 'image/jpeg', size: MAX_UPLOAD_BYTES + 1 })).toMatchObject({
      ok: false,
      message: 'Files can be up to 10 MB',
    })

    // The browser can lie about size and type; the upload route checks the real bytes.
    const r = await requestUpload(o.id, { dogId: o.dog, kind: 'photo', contentType: 'image/jpeg', size: 1000 })
    if (!r.ok) throw new Error(r.message)
    as(o.id)
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1)
    big.set(JPEG)
    expect((await put(r.data.upload.url, big)).status).toBe(413)
    expect((await put(r.data.upload.url, GIF)).status).toBe(415)
    expect((await put(r.data.upload.url, PDF)).status).toBe(415) // a PDF is a record, not a photo
    expect(await confirmUpload(o.id, { dogId: o.dog, kind: 'photo', path: r.data.path })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect((await put(r.data.upload.url, JPEG)).status).toBe(201)
    expect((await put(r.data.upload.url, JPEG)).status).toBe(409) // one use only

    // A tampered or expired token, or someone else's session, is refused.
    expect((await put(r.data.upload.url.replace(/token=./, 'token=x'), JPEG)).status).toBe(403)
    const expired = storage.signUploadToken({ p: `${o.hh}/${o.dog}/${crypto.randomUUID()}.jpg`, u: o.id, k: 'photo', t: 'image/jpeg', e: Date.now() - 1 })
    expect((await put(`/api/files/upload?token=${expired}`, JPEG)).status).toBe(403)
    const other = await ownerWithDog()
    as(other.id)
    const r2 = await requestUpload(o.id, { dogId: o.dog, kind: 'photo', contentType: 'image/jpeg', size: 10 })
    if (!r2.ok) throw new Error(r2.message)
    expect((await put(r2.data.upload.url, JPEG)).status).toBe(401)
  })

  it('one household cannot read, register or delete another household\'s file by guessing its path', async () => {
    const a = await ownerWithDog()
    const b = await ownerWithDog()
    const { path, id } = await upload(a, 'photo', JPEG, 'image/jpeg')
    const [file] = await listFilesFor(a.id, [a.dog])

    expect(await canReadPath(a.id, path)).toBe(true)
    expect(await canReadPath(b.id, path)).toBe(false)
    expect(await listFilesFor(b.id, [a.dog])).toEqual([])

    // B guesses the path: without a signature it is refused, and even with a valid one it is not found.
    as(b.id)
    expect((await get(`/api/files/read/${path}`)).status).toBe(403)
    expect((await get(file!.url)).status).toBe(404)
    as(null)
    expect((await get(file!.url)).status).toBe(401)
    as(a.id)
    expect((await get(file!.url)).status).toBe(200)

    // B cannot claim A's object as their own, upload into A's dog, or delete A's row.
    expect(await confirmUpload(b.id, { dogId: b.dog, kind: 'photo', path })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await confirmUpload(b.id, { dogId: a.dog, kind: 'photo', path })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await requestUpload(b.id, { dogId: a.dog, kind: 'photo', contentType: 'image/jpeg', size: 10 })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await deleteDogFile(b.id, id)).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect((await q(`select count(*)::int n from public.dog_files where id = $1`, [id]))[0].n).toBe(1)

    // Path tricks never reach the disk.
    expect(storage.parseDogFilePath(`${a.hh}/../${a.dog}/x.jpg`)).toBeNull()
    expect((await get(`/api/files/read/${a.hh}/..%2F..%2Fetc/passwd`)).status).toBe(404)
  })

  it('replaces and deletes files, which updates the photo count', async () => {
    const o = await ownerWithDog()
    const first = await upload(o, 'photo', JPEG, 'image/jpeg')
    await upload(o, 'photo', JPEG, 'image/jpeg')
    const third = await upload(o, 'photo', JPEG, 'image/jpeg')
    expect(third.progress.completed).toContain(3)

    const swapped = await upload(o, 'photo', PNG, 'image/png', first.id)
    expect(existsSync(join(uploads, first.path))).toBe(false)
    expect(existsSync(join(uploads, swapped.path))).toBe(true)
    expect((await listFilesFor(o.id, [o.dog])).length).toBe(3)

    const del = await deleteDogFile(o.id, third.id)
    expect(del).toMatchObject({ ok: true })
    expect(del.ok && del.data.progress.completed).not.toContain(3)
    expect(existsSync(join(uploads, third.path))).toBe(false)
    expect((await loadIntake(o.id))?.files.length).toBe(2)
  })

  it('the Supabase adapter signs uploads and reads in the private dog-files bucket', async () => {
    process.env.SUPABASE_URL = 'https://project.supabase.test'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key'
    resetEnv()
    const calls: { url: string; method: string }[] = []
    const fake: typeof fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      calls.push({ url, method: init?.method ?? 'GET' })
      if (url.includes('/object/upload/sign/')) return Response.json({ url: `/object/upload/sign/dog-files/a/b.jpg?token=signed-up` })
      if (url.includes('/object/sign/')) return Response.json({ signedURL: `/object/sign/dog-files/a/b.jpg?token=signed-read` })
      if (url.includes('/object/list/')) return Response.json([{ name: 'b.jpg', metadata: { size: 1234, mimetype: 'image/jpeg' } }])
      return Response.json([])
    }
    try {
      const s = storage.fileStore(fake)
      expect(s.mode).toBe('supabase')
      const path = `${crypto.randomUUID()}/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg`
      const up = await s.createUpload(path, { userId: 'u', kind: 'photo', contentType: 'image/jpeg' })
      expect(up.url).toContain('token=signed-up')
      expect(up.method).toBe('PUT')
      expect(calls[0]!.url).toBe(`https://project.supabase.test/storage/v1/object/upload/sign/dog-files/${path}`)
      expect(await s.readUrl(path)).toContain('token=signed-read')
      expect(calls[1]!.url).toBe(`https://project.supabase.test/storage/v1/object/sign/dog-files/${path}`)
      expect(await s.stat('a/b.jpg')).toEqual({ size: 1234, contentType: 'image/jpeg' })
    } finally {
      delete process.env.SUPABASE_URL
      delete process.env.SUPABASE_SERVICE_ROLE_KEY
      resetEnv()
    }
  })

  it('knows each accepted file type from its first bytes', () => {
    expect(storage.sniffType(JPEG)).toBe('image/jpeg')
    expect(storage.sniffType(PNG)).toBe('image/png')
    expect(storage.sniffType(PDF)).toBe('application/pdf')
    expect(storage.sniffType(HEIC)).toBe('image/heic')
    expect(storage.sniffType(GIF)).toBeNull()
  })
})
