import { beforeAll, describe, expect, it } from 'vitest'

const { newAdmin, q } = await import('./ops.fixtures')
const m = await import('@/server/siteMedia')
const { GET: mediaRoute } = await import('@/app/api/media/[id]/route')

/** A minimal JPEG header: SOI, then a SOF0 segment carrying height and width. */
function jpeg(w: number, h: number) {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]), sof, Buffer.alloc(64)])
}
function png(w: number, h: number) {
  const b = Buffer.alloc(40)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b)
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}

let admin: string
beforeAll(async () => {
  admin = await newAdmin()
  await q(`delete from public.site_testimonials`)
  await q(`delete from public.site_photos`)
})

describe('site photos', () => {
  it('reads the real type and size from the file header', () => {
    expect(m.sniffImage(jpeg(1600, 1200))).toEqual({ mime: 'image/jpeg', width: 1600, height: 1200 })
    expect(m.sniffImage(png(800, 1000))).toEqual({ mime: 'image/png', width: 800, height: 1000 })
    expect(m.sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
  })

  it('refuses files that are not photos, or are too small', async () => {
    expect(await m.addSitePhoto(admin, { placement: 'gallery', alt: '', caption: null, bytes: Buffer.from('not an image at all, honestly') })).toMatchObject({ ok: false })
    expect(await m.addSitePhoto(admin, { placement: 'gallery', alt: '', caption: null, bytes: jpeg(120, 90) })).toMatchObject({ ok: false })
  })

  it('a single-photo placement shows only the newest; the gallery shows them all in order', async () => {
    const a = await m.addSitePhoto(admin, { placement: 'hero', alt: 'First', caption: null, bytes: jpeg(1600, 2000) })
    const b = await m.addSitePhoto(admin, { placement: 'hero', alt: 'Second', caption: null, bytes: jpeg(1600, 2000) })
    for (const c of ['Biscuit', 'Juniper', 'Olive']) await m.addSitePhoto(admin, { placement: 'gallery', alt: c, caption: c, bytes: jpeg(1200, 1500) })
    const pub = await m.sitePhotosByPlacement()
    expect(pub.hero.map((p) => p.alt)).toEqual(['Second'])
    expect(pub.gallery.map((p) => p.caption)).toEqual(['Biscuit', 'Juniper', 'Olive'])
    expect((await m.listSitePhotos({ all: true })).filter((p) => p.placement === 'hero')).toHaveLength(2)

    // Showing the older one again hides the newer.
    expect(a.ok && b.ok).toBe(true)
    await m.updateSitePhoto(admin, (a as { id: string }).id, { published: true })
    expect((await m.sitePhotosByPlacement()).hero.map((p) => p.alt)).toEqual(['First'])
  })

  it('reorders, edits and deletes, and every change is audited', async () => {
    const olive = (await m.sitePhotosByPlacement()).gallery.find((p) => p.caption === 'Olive')!
    await m.updateSitePhoto(admin, olive.id, { move: 'up', caption: 'Olive, Far Hills' })
    expect((await m.sitePhotosByPlacement()).gallery.map((p) => p.caption)).toEqual(['Biscuit', 'Olive, Far Hills', 'Juniper'])
    expect(await m.deleteSitePhoto(admin, olive.id)).toEqual({ ok: true })
    expect((await m.sitePhotosByPlacement()).gallery).toHaveLength(2)
    const actions = (await q(`select action from public.audit_log where actor_id = $1`, [admin])).map((r) => r.action)
    expect(actions).toEqual(expect.arrayContaining(['site_photo_added', 'site_photo_changed', 'site_photo_deleted']))
  })

  it('serves published photos to anyone, with a long cache; hidden ones are not found', async () => {
    const [p] = (await m.sitePhotosByPlacement()).gallery
    const res = await mediaRoute(new Request(`http://x${p!.url}`), { params: Promise.resolve({ id: p!.id }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('cache-control')).toContain('immutable')
    await m.updateSitePhoto(admin, p!.id, { published: false })
    expect((await mediaRoute(new Request('http://x'), { params: Promise.resolve({ id: p!.id }) })).status).toBe(404)
    expect((await mediaRoute(new Request('http://x'), { params: Promise.resolve({ id: 'nope' }) })).status).toBe(404)
  })
})

describe('client reviews', () => {
  it('needs the client’s permission, and shows only what is published', async () => {
    expect(await m.addTestimonial(admin, { quote: 'Wonderful with our anxious rescue.', name: 'Dana R.', detail: null, photoId: null, permission: false })).toMatchObject({ ok: false })
    const r = await m.addTestimonial(admin, { quote: 'Wonderful with our anxious rescue.', name: 'Dana R.', detail: "Juniper's owner", photoId: null, permission: true })
    expect(r.ok).toBe(true)
    expect((await m.listTestimonials()).map((t) => t.name)).toEqual(['Dana R.'])
    await m.setTestimonial(admin, (r as { id: string }).id, 'hide')
    expect(await m.listTestimonials()).toEqual([])
    expect(await m.listTestimonials({ all: true })).toHaveLength(1)
    await m.setTestimonial(admin, (r as { id: string }).id, 'delete')
    expect(await m.listTestimonials({ all: true })).toEqual([])
  })
})
