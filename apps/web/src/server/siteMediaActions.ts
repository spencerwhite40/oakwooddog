'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { PLACEMENTS, addSitePhoto, addTestimonial, deleteSitePhoto, setTestimonial, updateSitePhoto, type MediaResult } from './siteMedia'

/** Admin actions for site photos and testimonials. Each checks for an admin, validates and refreshes the public pages. */

export type MediaState = { ok: boolean; message: string } | null

function refresh() {
  revalidatePath('/', 'layout')
}

const photoInput = z.object({
  placement: z.enum(PLACEMENTS),
  alt: z.string().trim().max(200).default(''),
  caption: z.string().trim().max(120).optional(),
})

/** One photo per call, so a phone on a slow connection uploads a batch one at a time with progress. */
export async function uploadSitePhotoAction(fd: FormData): Promise<MediaResult> {
  const s = await requireAdmin()
  if (!(await underLimit('site-photo', s.userId, 200, 3600))) return { ok: false, message: 'That is a lot of photos at once. Wait a few minutes and try again.' }
  const p = photoInput.safeParse({ placement: fd.get('placement'), alt: fd.get('alt') ?? '', caption: fd.get('caption') || undefined })
  if (!p.success) return { ok: false, message: 'Choose where the photo goes.' }
  const file = fd.get('file')
  if (!(file instanceof Blob) || file.size === 0) return { ok: false, message: 'Choose a photo.' }
  const r = await addSitePhoto(s.userId, { placement: p.data.placement, alt: p.data.alt, caption: p.data.caption ?? null, bytes: Buffer.from(await file.arrayBuffer()) })
  if (r.ok) refresh()
  return r
}

const editInput = z.object({
  id: z.string().uuid(),
  alt: z.string().trim().max(200).optional(),
  caption: z.string().trim().max(120).optional(),
  placement: z.enum(PLACEMENTS).optional(),
  published: z.enum(['true', 'false']).optional(),
  move: z.enum(['up', 'down']).optional(),
})

export async function editSitePhotoAction(_prev: MediaState, fd: FormData): Promise<MediaState> {
  const s = await requireAdmin()
  const raw = Object.fromEntries([...fd.entries()].filter(([k, v]) => !k.startsWith('$') && typeof v === 'string' && v !== ''))
  const p = editInput.safeParse(raw)
  if (!p.success) return { ok: false, message: 'Check the details and try again.' }
  const { id, published, caption, ...rest } = p.data
  const r = await updateSitePhoto(s.userId, id, {
    ...rest,
    caption: fd.has('caption') ? caption || null : undefined,
    published: published === undefined ? undefined : published === 'true',
  })
  if (!r.ok) return r
  refresh()
  return { ok: true, message: 'Saved.' }
}

export async function deleteSitePhotoAction(_prev: MediaState, fd: FormData): Promise<MediaState> {
  const s = await requireAdmin()
  const id = z.string().uuid().safeParse(fd.get('id'))
  if (!id.success) return { ok: false, message: 'Refresh the page and try again.' }
  const r = await deleteSitePhoto(s.userId, id.data)
  if (!r.ok) return r
  refresh()
  return { ok: true, message: 'Photo removed.' }
}

const quoteInput = z.object({
  quote: z.string().trim().min(10, 'The quote is too short.').max(600, 'Keep the quote under 600 characters.'),
  name: z.string().trim().min(1, 'Add the name the client agreed to, for example Dana R.').max(60),
  detail: z.string().trim().max(80).optional(),
  photoId: z.string().uuid().optional(),
  permission: z.literal('on', { message: 'Tick the box to confirm the client agreed to be quoted.' }),
})

export async function addTestimonialAction(_prev: MediaState, fd: FormData): Promise<MediaState> {
  const s = await requireAdmin()
  const p = quoteInput.safeParse({
    quote: fd.get('quote'),
    name: fd.get('name'),
    detail: fd.get('detail') || undefined,
    photoId: fd.get('photoId') || undefined,
    permission: fd.get('permission'),
  })
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? 'Check the details.' }
  const r = await addTestimonial(s.userId, { ...p.data, detail: p.data.detail ?? null, photoId: p.data.photoId ?? null, permission: true })
  if (!r.ok) return r
  refresh()
  return { ok: true, message: 'Added. It is on the home page now.' }
}

export async function testimonialAction(_prev: MediaState, fd: FormData): Promise<MediaState> {
  const s = await requireAdmin()
  const id = z.string().uuid().safeParse(fd.get('id'))
  const op = z.enum(['publish', 'hide', 'delete']).safeParse(fd.get('op'))
  if (!id.success || !op.success) return { ok: false, message: 'Refresh the page and try again.' }
  const r = await setTestimonial(s.userId, id.data, op.data)
  if (!r.ok) return r
  refresh()
  return { ok: true, message: op.data === 'delete' ? 'Removed.' : op.data === 'hide' ? 'Hidden from the site.' : 'Shown on the site.' }
}
