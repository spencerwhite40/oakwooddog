import 'server-only'
import { withService } from '@/lib/db'

/**
 * Photos and client words for the public site. The admin uploads photos (resized in the browser first) and
 * enters testimonials with the client's permission; the public pages read only what is published.
 */

export const PLACEMENTS = ['hero', 'story', 'walks', 'visits', 'stays', 'gallery', 'founder', 'closing'] as const
export type Placement = (typeof PLACEMENTS)[number]

/** What each placement is for, in the admin's words, and how many photos it uses. */
export const PLACEMENT_INFO: Record<Placement, { label: string; help: string; many: boolean }> = {
  hero: { label: 'Home page, top', help: 'The first photo visitors see. A happy dog, sharp and well lit. Wide (landscape) works best.', many: false },
  story: { label: 'Home page, our standard', help: 'A calm moment on a walk: a leash, a lawn, a street in Oakwood.', many: false },
  walks: { label: 'Service: walks', help: 'A dog out on a walk.', many: false },
  visits: { label: 'Service: drop-in visits', help: 'A dog at home: on the couch, at the door, being fed.', many: false },
  stays: { label: 'Service: overnight stays', help: 'A relaxed, sleepy dog at home in the evening.', many: false },
  gallery: { label: 'Happy clients gallery', help: 'As many as you like. Add the dog’s name as the caption. Shown as a scrolling gallery.', many: true },
  founder: { label: 'About you', help: 'You with a dog. Shown beside your personal note.', many: false },
  closing: { label: 'Home page, last section', help: 'A warm, quiet photo for the final invitation. Wide works best.', many: false },
}

export type SitePhoto = { id: string; placement: Placement; alt: string; caption: string | null; width: number; height: number; url: string; published: boolean; sort: number }
export type SiteTestimonial = { id: string; quote: string; name: string; detail: string | null; photo: SitePhoto | null; published: boolean; sort: number }

export const MAX_PHOTO_BYTES = 4_000_000
const url = (id: string, at: Date) => `/api/media/${id}?v=${at.getTime().toString(36)}`

type PhotoRow = { id: string; placement: Placement; alt: string; caption: string | null; width: number; height: number; published: boolean; sort: number; created_at: Date }
const toPhoto = (r: PhotoRow): SitePhoto => ({ id: r.id, placement: r.placement, alt: r.alt, caption: r.caption, width: r.width, height: r.height, published: r.published, sort: r.sort, url: url(r.id, r.created_at) })
const PHOTO_COLS = 'id, placement, alt, caption, width, height, published, sort, created_at'

/** Every photo, newest last within a placement. `all` includes unpublished ones (the admin page). */
export async function listSitePhotos(opts: { all?: boolean } = {}): Promise<SitePhoto[]> {
  try {
    const rows = await withService((c) =>
      c.query<PhotoRow>(`select ${PHOTO_COLS} from public.site_photos ${opts.all ? '' : 'where published'} order by placement, sort, created_at`),
    )
    return rows.rows.map(toPhoto)
  } catch {
    // Before migration 0031 runs (or with no database), the site still renders with its designed fallbacks.
    return []
  }
}

/** Published photos grouped by placement, for the public pages. */
export async function sitePhotosByPlacement(): Promise<Record<Placement, SitePhoto[]>> {
  const out = Object.fromEntries(PLACEMENTS.map((p) => [p, [] as SitePhoto[]])) as Record<Placement, SitePhoto[]>
  for (const p of await listSitePhotos()) out[p.placement].push(p)
  return out
}

export async function listTestimonials(opts: { all?: boolean } = {}): Promise<SiteTestimonial[]> {
  try {
    const rows = await withService((c) =>
      c.query<{ id: string; quote: string; name: string; detail: string | null; published: boolean; sort: number; photo: PhotoRow | null }>(
        `select t.id, t.quote, t.name, t.detail, t.published, t.sort,
                case when p.id is not null and (p.published or $1) then json_build_object('id', p.id, 'placement', p.placement, 'alt', p.alt, 'caption', p.caption,
                  'width', p.width, 'height', p.height, 'published', p.published, 'sort', p.sort, 'created_at', p.created_at) end as photo
           from public.site_testimonials t left join public.site_photos p on p.id = t.photo_id
          where t.published or $1
          order by t.sort, t.created_at`,
        [opts.all === true],
      ),
    )
    return rows.rows.map((r) => ({ ...r, photo: r.photo ? toPhoto({ ...r.photo, created_at: new Date(r.photo.created_at) }) : null }))
  } catch {
    return []
  }
}

/** The bytes of one photo for /api/media; unpublished photos only for the admin. */
export async function photoBytes(id: string, opts: { admin: boolean }): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null
  const r = await withService((c) => c.query<{ bytes: Buffer; mime: string; published: boolean }>(`select bytes, mime, published from public.site_photos where id = $1`, [id]))
  const row = r.rows[0]
  if (!row || (!row.published && !opts.admin)) return null
  return { bytes: row.bytes, mime: row.mime }
}

/** Reads the real type and size from the file's own header; never trusts what the browser says. */
export function sniffImage(b: Buffer): { mime: 'image/jpeg' | 'image/png' | 'image/webp'; width: number; height: number } | null {
  if (b.length > 24 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') {
    return { mime: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  }
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = b.toString('ascii', 12, 16)
    if (chunk === 'VP8X') return { mime: 'image/webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) }
    if (chunk === 'VP8 ') return { mime: 'image/webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
    if (chunk === 'VP8L') {
      const bits = b.readUInt32LE(21)
      return { mime: 'image/webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
    }
    return null
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const marker = b[i + 1]!
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
        i += marker === 0xff ? 1 : 2
        continue
      }
      const len = b.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: 'image/jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
      }
      i += 2 + len
    }
  }
  return null
}

export type AddPhoto = { placement: Placement; alt: string; caption: string | null; bytes: Buffer }
export type MediaResult = { ok: true; id?: string } | { ok: false; message: string }

export async function addSitePhoto(adminId: string, p: AddPhoto): Promise<MediaResult> {
  if (p.bytes.length > MAX_PHOTO_BYTES) return { ok: false, message: 'That photo is too large. Try a smaller one.' }
  const img = sniffImage(p.bytes)
  if (!img) return { ok: false, message: 'That file is not a photo we can use. Use a JPEG, PNG or WebP.' }
  if (img.width < 200 || img.height < 200 || img.width > 4000 || img.height > 4000) {
    return { ok: false, message: 'That photo is too small. Use one at least 800 pixels wide.' }
  }
  const id = await withService(async (c) => {
    const sort = (await c.query<{ n: number }>(`select coalesce(max(sort), 0) + 1 as n from public.site_photos where placement = $1`, [p.placement])).rows[0]!.n
    const r = await c.query<{ id: string }>(
      `insert into public.site_photos (placement, alt, caption, mime, width, height, bytes, sort, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [p.placement, p.alt, p.caption, img.mime, img.width, img.height, p.bytes, sort, adminId],
    )
    const newId = r.rows[0]!.id
    // A single-photo placement shows the newest; older ones stay in the library, unpublished.
    if (!PLACEMENT_INFO[p.placement].many) await c.query(`update public.site_photos set published = false where placement = $1 and id <> $2`, [p.placement, newId])
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, 'site_photo_added', 'site_photo', $2, $3)`, [
      adminId,
      newId,
      { placement: p.placement, width: img.width, height: img.height },
    ])
    return newId
  })
  return { ok: true, id }
}

export async function updateSitePhoto(
  adminId: string,
  id: string,
  patch: { alt?: string; caption?: string | null; placement?: Placement; published?: boolean; move?: 'up' | 'down' },
): Promise<MediaResult> {
  return withService(async (c) => {
    const cur = (await c.query<{ placement: Placement; sort: number }>(`select placement, sort from public.site_photos where id = $1`, [id])).rows[0]
    if (!cur) return { ok: false, message: 'That photo is gone. Refresh the page.' }
    const placement = patch.placement ?? cur.placement
    if (patch.move) {
      const swap = (
        await c.query<{ id: string; sort: number }>(
          patch.move === 'up'
            ? `select id, sort from public.site_photos where placement = $1 and sort < $2 order by sort desc limit 1`
            : `select id, sort from public.site_photos where placement = $1 and sort > $2 order by sort asc limit 1`,
          [cur.placement, cur.sort],
        )
      ).rows[0]
      if (swap) {
        await c.query(`update public.site_photos set sort = $2 where id = $1`, [swap.id, cur.sort])
        await c.query(`update public.site_photos set sort = $2 where id = $1`, [id, swap.sort])
      }
    }
    await c.query(
      `update public.site_photos set alt = coalesce($2, alt), caption = case when $3::boolean then $4 else caption end,
              placement = $5, published = coalesce($6, published) where id = $1`,
      [id, patch.alt ?? null, patch.caption !== undefined, patch.caption ?? null, placement, patch.published ?? null],
    )
    if (patch.published && !PLACEMENT_INFO[placement].many) {
      await c.query(`update public.site_photos set published = false where placement = $1 and id <> $2`, [placement, id])
    }
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, 'site_photo_changed', 'site_photo', $2, $3)`, [adminId, id, patch])
    return { ok: true }
  })
}

export async function deleteSitePhoto(adminId: string, id: string): Promise<MediaResult> {
  return withService(async (c) => {
    const r = await c.query(`delete from public.site_photos where id = $1`, [id])
    if (!r.rowCount) return { ok: false, message: 'That photo is already gone.' }
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id) values ($1, 'site_photo_deleted', 'site_photo', $2)`, [adminId, id])
    return { ok: true }
  })
}

export type TestimonialInput = { quote: string; name: string; detail: string | null; photoId: string | null; permission: boolean }

export async function addTestimonial(adminId: string, t: TestimonialInput): Promise<MediaResult> {
  if (!t.permission) return { ok: false, message: 'Tick the box to confirm the client agreed to be quoted.' }
  return withService(async (c) => {
    const sort = (await c.query<{ n: number }>(`select coalesce(max(sort), 0) + 1 as n from public.site_testimonials`)).rows[0]!.n
    const r = await c.query<{ id: string }>(
      `insert into public.site_testimonials (quote, name, detail, photo_id, permission_confirmed, sort, created_by) values ($1, $2, $3, $4, true, $5, $6) returning id`,
      [t.quote, t.name, t.detail, t.photoId, sort, adminId],
    )
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, 'site_testimonial_added', 'site_testimonial', $2, $3)`, [
      adminId,
      r.rows[0]!.id,
      { name: t.name },
    ])
    return { ok: true, id: r.rows[0]!.id }
  })
}

export async function setTestimonial(adminId: string, id: string, op: 'publish' | 'hide' | 'delete'): Promise<MediaResult> {
  return withService(async (c) => {
    const r =
      op === 'delete'
        ? await c.query(`delete from public.site_testimonials where id = $1`, [id])
        : await c.query(`update public.site_testimonials set published = $2 where id = $1`, [id, op === 'publish'])
    if (!r.rowCount) return { ok: false, message: 'That testimonial is gone. Refresh the page.' }
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, $2, 'site_testimonial', $3, null)`, [adminId, `site_testimonial_${op}`, id])
    return { ok: true }
  })
}
