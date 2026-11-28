'use client'

import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { Button, Icon, IconButton, Modal, buttonClasses, cx, focusRing } from '@opc/ui'
import { clock } from './words'

export type StripPhoto = { kind: 'halfway' | 'dropoff'; url: string | null; note: string; at: string }

const KIND = { halfway: 'Halfway', dropoff: 'Drop-off' } as const

/** G-13 photo strip (up to six) that opens P-09, the full-screen viewer with the dog name, time, swipe and save. */
export function PhotoStrip({ photos, dogNames }: { photos: StripPhoto[]; dogNames: string }) {
  const shown = photos.filter((p) => p.url).slice(0, 6)
  const [open, setOpen] = useState<number | null>(null)
  const touch = useRef<number | null>(null)
  if (!shown.length) return null
  const cur = open == null ? null : shown[open]
  const go = (d: number) => setOpen((i) => (i == null ? i : (i + d + shown.length) % shown.length))
  return (
    <>
      <ul className="flex gap-sm overflow-x-auto pb-xs" aria-label="Walk photos">
        {shown.map((p, i) => (
          <li key={`${p.kind}-${i}`} className="w-1/3 shrink-0 sm:w-1/4">
            <button type="button" onClick={() => setOpen(i)} className={cx('block w-full overflow-hidden rounded-card border border-default bg-surface text-left', focusRing)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived private photo URL */}
              <img src={p.url!} alt={`${KIND[p.kind]} photo of ${dogNames}`} className="aspect-photo w-full object-cover" />
              <span className="block p-xs text-caption">
                {KIND[p.kind]}, {clock(p.at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={cur != null}
        onClose={() => setOpen(null)}
        title={cur ? `${dogNames}, ${KIND[cur.kind].toLowerCase()} photo` : 'Photo'}
        description={cur ? `Taken at ${clock(cur.at)}` : undefined}
        footer={
          cur ? (
            <>
              <a href={cur.url!} download className={buttonClasses('secondary')}>
                <Icon icon={Download} />
                Save photo
              </a>
              <Button variant="primary" onClick={() => setOpen(null)}>
                Close
              </Button>
            </>
          ) : null
        }
      >
        {cur ? (
          <div
            className="flex flex-col gap-sm"
            onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
            onTouchEnd={(e) => {
              const x = e.changedTouches[0]?.clientX
              if (touch.current != null && x != null && Math.abs(x - touch.current) > 40) go(x < touch.current ? 1 : -1)
              touch.current = null
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') go(1)
              if (e.key === 'ArrowLeft') go(-1)
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived private photo URL */}
            <img src={cur.url!} alt={`${KIND[cur.kind]} photo of ${dogNames}`} className="w-full rounded-card object-contain" />
            {cur.note ? <p className="text-body">{cur.note}</p> : null}
            {shown.length > 1 ? (
              <div className="flex items-center justify-between">
                <IconButton icon={ChevronLeft} label="Previous photo" onClick={() => go(-1)} />
                <span className="text-small text-secondary">
                  {open! + 1} of {shown.length}
                </span>
                <IconButton icon={ChevronRight} label="Next photo" onClick={() => go(1)} />
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  )
}
