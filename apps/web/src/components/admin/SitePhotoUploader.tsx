'use client'

import { useActionState, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Trash2 } from 'lucide-react'
import { Banner, Button, Checkbox, Icon, Select, TextArea, TextField, buttonClasses, cx } from '@opc/ui'
import {
  addTestimonialAction,
  deleteSitePhotoAction,
  editSitePhotoAction,
  testimonialAction,
  uploadSitePhotoAction,
  type MediaState,
} from '@/server/siteMediaActions'

/** The longest side after resizing: sharp on a large screen, a few hundred KB on the wire. */
const MAX_SIDE = 2000

/** Resizes in the browser so a 12 MB phone photo uploads as about 400 KB, the right way up. */
async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale)
  const h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('resize failed'))), 'image/jpeg', 0.86))
}

type Placement = { value: string; label: string; help: string; many: boolean }
type Item = { name: string; state: 'waiting' | 'sending' | 'done' | 'failed'; message?: string }

/** Pick one or many photos (camera roll on a phone), choose where they go, and they upload one by one. */
export function PhotoUploader({ placements, initial = 'gallery' }: { placements: Placement[]; initial?: string }) {
  const router = useRouter()
  const [placement, setPlacement] = useState(initial)
  const [items, setItems] = useState<Item[]>([])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const info = placements.find((p) => p.value === placement)

  async function send(files: File[]) {
    if (!files.length) return
    const list = info?.many ? files : files.slice(0, 1)
    setBusy(true)
    setItems(list.map((f) => ({ name: f.name, state: 'waiting' })))
    for (let i = 0; i < list.length; i++) {
      const f = list[i]!
      setItems((xs) => xs.map((x, j) => (j === i ? { ...x, state: 'sending' } : x)))
      try {
        const blob = await shrink(f)
        const fd = new FormData()
        fd.set('placement', placement)
        fd.set('file', blob, f.name.replace(/\.\w+$/, '') + '.jpg')
        const r = await uploadSitePhotoAction(fd)
        setItems((xs) => xs.map((x, j) => (j === i ? { ...x, state: r.ok ? 'done' : 'failed', message: r.ok ? undefined : r.message } : x)))
      } catch {
        setItems((xs) => xs.map((x, j) => (j === i ? { ...x, state: 'failed', message: 'This photo could not be read. Try a JPEG or a screenshot of it.' } : x)))
      }
    }
    setBusy(false)
    if (input.current) input.current.value = ''
    router.refresh()
  }

  const done = items.filter((x) => x.state === 'done').length
  return (
    <div className="flex flex-col gap-md">
      <Select
        label="Where should it go?"
        value={placement}
        onChange={(e) => setPlacement(e.target.value)}
        options={placements.map((p) => ({ value: p.value, label: p.label }))}
        help={info ? `${info.help}${info.many ? '' : ' The newest photo here is the one shown.'}` : undefined}
      />
      <input ref={input} type="file" accept="image/*" multiple={info?.many} className="sr-only" id="site-photo-file" onChange={(e) => send([...(e.target.files ?? [])])} disabled={busy} />
      <label htmlFor="site-photo-file" className={cx(buttonClasses('primary', 'lg', true), busy && 'pointer-events-none opacity-60')} aria-disabled={busy}>
        <Icon icon={ImagePlus} /> {busy ? 'Uploading…' : info?.many ? 'Choose photos' : 'Choose a photo'}
      </label>
      {items.length ? (
        <div className="flex flex-col gap-xs" aria-live="polite">
          <p className="text-small font-semibold">
            {done} of {items.length} uploaded
          </p>
          <ul className="flex flex-col gap-xs text-small">
            {items.map((x, i) => (
              <li key={i} className={cx('flex justify-between gap-sm', x.state === 'failed' ? 'text-danger' : 'text-secondary')}>
                <span className="truncate">{x.name}</span>
                <span className="shrink-0">{x.state === 'done' ? 'Done' : x.state === 'sending' ? 'Uploading' : x.state === 'failed' ? x.message : 'Waiting'}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function Msg({ state }: { state: MediaState }) {
  return state ? <Banner tone={state.ok ? 'success' : 'error'}>{state.message}</Banner> : null
}

/** One photo in the library: its words, where it shows, order, hide, delete. */
export function PhotoEditor({
  photo,
  placements,
  first,
  last,
}: {
  photo: { id: string; url: string; alt: string; caption: string | null; placement: string; published: boolean; width: number; height: number }
  placements: Placement[]
  first: boolean
  last: boolean
}) {
  const [state, action, pending] = useActionState(editSitePhotoAction, null)
  const [delState, del, deleting] = useActionState(deleteSitePhotoAction, null)
  return (
    <li className={cx('flex flex-col gap-sm rounded-card border border-default bg-surface p-sm', !photo.published && 'opacity-70')}>
      {/* Our own route; the dimensions are known, so the layout never jumps. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.url} alt={photo.alt || 'Site photo'} width={photo.width} height={photo.height} loading="lazy" className="aspect-photo w-full rounded-control object-cover" />
      <Msg state={state ?? delState} />
      <form action={action} className="flex flex-col gap-sm">
        <input type="hidden" name="id" value={photo.id} />
        <TextField label="Caption (optional)" name="caption" defaultValue={photo.caption ?? ''} maxLength={120} placeholder="Juniper, Far Hills" />
        <TextField label="Describe the photo" name="alt" defaultValue={photo.alt} maxLength={200} placeholder="A golden retriever smiling on a leafy street" help="Read aloud to people who cannot see it, and used by search engines." />
        <Select label="Shows in" name="placement" defaultValue={photo.placement} options={placements.map((p) => ({ value: p.value, label: p.label }))} />
        <div className="flex flex-wrap gap-xs">
          <Button type="submit" loading={pending}>
            Save
          </Button>
          <Button type="submit" name="published" value={photo.published ? 'false' : 'true'} variant="secondary">
            <span className="inline-flex items-center gap-xs">
              <Icon icon={photo.published ? EyeOff : Eye} /> {photo.published ? 'Hide' : 'Show'}
            </span>
          </Button>
          <Button type="submit" name="move" value="up" variant="ghost" disabled={first} aria-label="Move earlier">
            <Icon icon={ArrowUp} />
          </Button>
          <Button type="submit" name="move" value="down" variant="ghost" disabled={last} aria-label="Move later">
            <Icon icon={ArrowDown} />
          </Button>
        </div>
      </form>
      <form
        action={del}
        onSubmit={(e) => {
          if (!confirm('Delete this photo for good?')) e.preventDefault()
        }}
      >
        <input type="hidden" name="id" value={photo.id} />
        <Button type="submit" variant="ghost" loading={deleting}>
          <span className="inline-flex items-center gap-xs text-danger">
            <Icon icon={Trash2} /> Delete
          </span>
        </Button>
      </form>
    </li>
  )
}

export function TestimonialForm({ photos }: { photos: { id: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addTestimonialAction, null)
  return (
    <form action={action} className="flex flex-col gap-sm">
      <Msg state={state} />
      <TextArea label="What the client said" name="quote" required maxLength={600} rows={4} help="Their own words. Trim for length, but do not reword." />
      <TextField label="Name, as they agreed to be named" name="name" required maxLength={60} placeholder="Dana R." />
      <TextField label="Detail (optional)" name="detail" maxLength={80} placeholder="Juniper's owner, Far Hills" />
      <Select label="Photo (optional)" name="photoId" placeholder="No photo" options={photos.map((p) => ({ value: p.id, label: p.label }))} help="Pick from your uploaded photos, ideally their dog." />
      <Checkbox name="permission" required label="The client agreed to be quoted on the website with this name." />
      <div>
        <Button type="submit" loading={pending}>
          Add to the site
        </Button>
      </div>
    </form>
  )
}

export function TestimonialRowActions({ id, published }: { id: string; published: boolean }) {
  const [state, action, pending] = useActionState(testimonialAction, null)
  return (
    <form action={action} className="flex flex-col gap-xs">
      <Msg state={state} />
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap gap-xs">
        <Button type="submit" name="op" value={published ? 'hide' : 'publish'} variant="secondary" loading={pending}>
          {published ? 'Hide' : 'Show'}
        </Button>
        <Button
          type="submit"
          name="op"
          value="delete"
          variant="ghost"
         
          onClick={(e) => {
            if (!confirm('Delete these words for good?')) e.preventDefault()
          }}
        >
          <span className="text-danger">Delete</span>
        </Button>
      </div>
    </form>
  )
}
