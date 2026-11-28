import 'server-only'
import { randomUUID } from 'node:crypto'
import {
  ALLOWED_TYPES,
  EXTENSION_FOR,
  MAX_PHOTOS_PER_DOG,
  MAX_RECORDS_PER_DOG,
  MAX_UPLOAD_BYTES,
  fieldErrors,
  uploadConfirm,
  uploadRequest,
  type DogFileKind,
} from '@opc/core/schemas'
import { withUser, type Tx } from '@/lib/db'
import { householdId } from '@/lib/owner'
import { fileStore, parseDogFilePath, type UploadTarget } from '@/lib/storage'
import { recomputeProgress, type Progress } from './intakeProgress'

/** Photos and records (WP-2.4). Every step checks, as the owner under row-level security, that the dog is theirs. */

export type DogFileView = { id: string; dogId: string; kind: DogFileKind; url: string; isPdf: boolean; createdAt: string }
export type FileResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string; errors?: Record<string, string> }

const fail = (code: string, message: string) => ({ ok: false as const, code, message })

async function ownDog(c: Tx, dogId: string): Promise<string | null> {
  const hh = await householdId(c)
  if (!hh) return null
  const r = await c.query(`select household_id from public.dogs where id = $1 and household_id = $2 and not archived`, [dogId, hh])
  return r.rows[0]?.household_id ?? null
}

/** Step one of an upload: a path inside the owner's own folder and a signed, short-lived upload target. */
export async function requestUpload(uid: string, input: unknown): Promise<FileResult<{ path: string; upload: UploadTarget }>> {
  const p = uploadRequest.safeParse(input)
  if (!p.success) {
    const errors = fieldErrors(p.error)
    return { ok: false, code: 'INVALID_INPUT', message: errors.size ?? 'That file cannot be uploaded.', errors }
  }
  const { dogId, kind, contentType, replaceId } = p.data
  if (!ALLOWED_TYPES[kind].includes(contentType)) {
    return fail('BAD_TYPE', kind === 'photo' ? 'Photos can be JPEG, PNG or HEIC.' : 'Records can be a PDF or a photo (JPEG, PNG or HEIC).')
  }
  const ready = await withUser(uid, async (c) => {
    const hh = await ownDog(c, dogId)
    if (!hh) return fail('NOT_FOUND', 'We could not find that dog.')
    if (replaceId) {
      const old = await c.query(`select 1 from public.dog_files where id = $1 and dog_id = $2 and kind = $3`, [replaceId, dogId, kind])
      if (!old.rowCount) return fail('NOT_FOUND', 'We could not find the file to replace.')
    } else {
      const n = (await c.query(`select count(*)::int n from public.dog_files where dog_id = $1 and kind = $2`, [dogId, kind])).rows[0].n
      const max = kind === 'photo' ? MAX_PHOTOS_PER_DOG : MAX_RECORDS_PER_DOG
      if (n >= max) return fail('LIMIT', `You can keep up to ${max} ${kind === 'photo' ? 'photos' : 'records'} for each dog. Delete one first.`)
    }
    return { ok: true as const, hh }
  })
  if (!ready.ok) return ready
  const path = `${ready.hh}/${dogId}/${randomUUID()}.${EXTENSION_FOR[contentType]}`
  const upload = await fileStore().createUpload(path, { userId: uid, kind, contentType })
  return { ok: true, data: { path, upload } }
}

/** Step two: the file is in storage. Check its real size and type, then record it in dog_files. */
export async function confirmUpload(uid: string, input: unknown): Promise<FileResult<{ id: string; progress: Progress }>> {
  const p = uploadConfirm.safeParse(input)
  if (!p.success) return fail('INVALID_INPUT', 'That upload could not be saved.')
  const { dogId, kind, path, replaceId } = p.data
  const parts = parseDogFilePath(path)
  if (!parts || parts.dogId !== dogId) return fail('FORBIDDEN', 'That upload could not be saved.')
  const hh = await withUser(uid, (c) => ownDog(c, dogId))
  // The path must sit in the owner's own household folder: never record (and so never serve) another's file.
  if (!hh || parts.householdId !== hh) return fail('FORBIDDEN', 'That upload could not be saved.')
  const store = fileStore()
  const obj = await store.stat(path)
  if (!obj) return fail('NOT_FOUND', 'The upload did not finish. Try again.')
  if (obj.size > MAX_UPLOAD_BYTES) {
    await store.remove([path])
    return fail('TOO_LARGE', 'Files can be up to 10 MB.')
  }
  if (obj.contentType && !ALLOWED_TYPES[kind].includes(obj.contentType)) {
    await store.remove([path])
    return fail('BAD_TYPE', kind === 'photo' ? 'Photos can be JPEG, PNG or HEIC.' : 'Records can be a PDF or a photo.')
  }
  const out = await withUser(uid, async (c) => {
    const id = (
      await c.query(`insert into public.dog_files (dog_id, kind, path, uploaded_by) values ($1, $2, $3, $4) returning id`, [dogId, kind, path, uid])
    ).rows[0].id as string
    let oldPath: string | null = null
    if (replaceId) {
      oldPath = (await c.query(`delete from public.dog_files where id = $1 and dog_id = $2 returning path`, [replaceId, dogId])).rows[0]?.path ?? null
    }
    return { id, oldPath, progress: await recomputeProgress(c, hh) }
  })
  if (out.oldPath) await store.remove([out.oldPath])
  return { ok: true, data: { id: out.id, progress: out.progress } }
}

export async function deleteDogFile(uid: string, fileId: string): Promise<FileResult<{ progress: Progress }>> {
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return fail('NOT_FOUND', 'We could not find that file.')
  const out = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return null
    const r = await c.query(
      `delete from public.dog_files f using public.dogs d where f.id = $1 and d.id = f.dog_id and d.household_id = $2 returning f.path`,
      [fileId, hh],
    )
    if (!r.rowCount) return null
    return { path: r.rows[0].path as string, progress: await recomputeProgress(c, hh) }
  })
  if (!out) return fail('NOT_FOUND', 'We could not find that file.')
  await fileStore().remove([out.path])
  return { ok: true, data: { progress: out.progress } }
}

/** Files for these dogs, each with a short-lived read URL. Only rows the owner can see come back. */
export async function listFilesFor(uid: string, dogIds: string[]): Promise<DogFileView[]> {
  if (!dogIds.length) return []
  const rows = await withUser(
    uid,
    async (c) =>
      (await c.query(`select id, dog_id, kind, path, created_at from public.dog_files where dog_id = any ($1::uuid[]) order by created_at, id`, [dogIds])).rows,
  )
  const store = fileStore()
  const out: DogFileView[] = []
  for (const r of rows) {
    out.push({
      id: r.id,
      dogId: r.dog_id,
      kind: r.kind,
      url: await store.readUrl(r.path),
      isPdf: String(r.path).endsWith('.pdf'),
      createdAt: new Date(r.created_at).toISOString(),
    })
  }
  return out
}

/** The read route's ownership check: the path must be a dog_files row this user can see. */
export async function canReadPath(uid: string, path: string): Promise<boolean> {
  if (!parseDogFilePath(path)) return false
  return withUser(uid, async (c) => Boolean((await c.query(`select 1 from public.dog_files where path = $1`, [path])).rowCount))
}
