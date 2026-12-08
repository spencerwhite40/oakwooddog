'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Icon, cx, focusRing } from '@opc/ui'

type Photo = { id: string; url: string; alt: string; caption: string | null; width: number; height: number }

const arrow = cx(
  'inline-flex size-tap items-center justify-center rounded-full border border-accent text-accent transition-colors hover:bg-accent hover:text-inverse disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-accent',
  focusRing,
)

/** Happy clients: a row of photos that swipes on a phone and pages with arrows on a computer. */
export function PhotoCarousel({ photos, label }: { photos: Photo[]; label: string }) {
  const track = useRef<HTMLUListElement>(null)
  const [edge, setEdge] = useState({ start: true, end: false })

  const update = useCallback(() => {
    const el = track.current
    if (!el) return
    setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 })
  }, [])
  useEffect(() => {
    update()
    const el = track.current
    el?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      el?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [update])

  const page = (dir: 1 | -1) => {
    const el = track.current
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: reduce ? 'auto' : 'smooth' })
  }

  return (
    <div className="flex flex-col gap-md" role="region" aria-roledescription="carousel" aria-label={label}>
      {/* design-exception: hides the scrollbar on the swipe row; arrows and swipe do the paging */}
      <ul ref={track} className="-mx-md flex snap-x snap-mandatory scroll-px-md gap-md overflow-x-auto scroll-smooth px-md pb-sm md:mx-0 md:scroll-px-0 md:px-0 [scrollbar-width:none] motion-reduce:scroll-auto">
        {photos.map((p, i) => (
          <li key={p.id} className="w-4/5 shrink-0 snap-start sm:w-2/5 lg:w-3/10" aria-roledescription="slide" aria-label={`${i + 1} of ${photos.length}`}>
            <figure className="m-0 flex flex-col gap-sm">
              <div className="relative aspect-portrait overflow-hidden rounded-card bg-inverse-deep">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.alt || p.caption || 'A happy client'} width={p.width} height={p.height} loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
                <span aria-hidden="true" className="pointer-events-none absolute inset-sm rounded-control border border-accent opacity-50" />
              </div>
              {p.caption ? <figcaption className="font-serif text-heading font-normal italic">{p.caption}</figcaption> : null}
            </figure>
          </li>
        ))}
      </ul>
      {photos.length > 1 ? (
        <div className="flex items-center justify-end gap-sm">
          <button type="button" className={arrow} onClick={() => page(-1)} disabled={edge.start} aria-label="Previous photos">
            <Icon icon={ChevronLeft} />
          </button>
          <button type="button" className={arrow} onClick={() => page(1)} disabled={edge.end} aria-label="More photos">
            <Icon icon={ChevronRight} />
          </button>
        </div>
      ) : null}
    </div>
  )
}

type Quote = { id: string; quote: string; name: string; detail: string | null; photo: Photo | null }

/** Client words, one at a time, with their dog. Moves on its own every few seconds unless the reader is on it. */
export function TestimonialCarousel({ quotes }: { quotes: Quote[] }) {
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  const n = quotes.length
  useEffect(() => {
    if (n < 2 || paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => setI((x) => (x + 1) % n), 8000)
    return () => clearInterval(t)
  }, [n, paused])
  const q = quotes[i]
  if (!q) return null
  return (
    <div
      className="flex flex-col gap-lg"
      role="region"
      aria-roledescription="carousel"
      aria-label="What clients say"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <figure key={q.id} className="m-0 grid items-center gap-xl motion-safe:animate-fade-in md:grid-cols-5">
        {q.photo ? (
          <div className="relative mx-auto aspect-square w-3/5 overflow-hidden rounded-full border border-accent md:col-span-2 md:w-4/5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={q.photo.url} alt={q.photo.alt || `${q.name}'s dog`} width={q.photo.width} height={q.photo.height} loading="lazy" className="absolute inset-0 size-full object-cover" />
          </div>
        ) : null}
        <div className={cx('flex flex-col gap-md', q.photo ? 'md:col-span-3' : 'md:col-span-5 md:items-center md:text-center')}>
          <blockquote className="m-0 font-serif text-heading font-normal italic md:text-title">
            <span aria-hidden="true" className="text-accent">
              &ldquo;
            </span>
            {q.quote}
            <span aria-hidden="true" className="text-accent">
              &rdquo;
            </span>
          </blockquote>
          <span aria-hidden="true" className="block h-px w-xl bg-accent" />
          <figcaption className="text-label text-secondary">
            {q.name}
            {q.detail ? <span className="font-normal normal-case tracking-normal">, {q.detail}</span> : null}
          </figcaption>
        </div>
      </figure>
      {n > 1 ? (
        <div className="flex items-center justify-center gap-md">
          <button type="button" className={arrow} onClick={() => setI((i - 1 + n) % n)} aria-label="Previous review">
            <Icon icon={ChevronLeft} />
          </button>
          <div className="flex gap-xs" role="tablist" aria-label="Choose a review">
            {quotes.map((x, j) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={j === i}
                aria-label={`Review ${j + 1} of ${n}`}
                onClick={() => setI(j)}
                className={cx('flex size-tap items-center justify-center', focusRing)}
              >
                <span className={cx('block size-sm rounded-full border border-accent transition-colors', j === i && 'bg-accent')} />
              </button>
            ))}
          </div>
          <button type="button" className={arrow} onClick={() => setI((i + 1) % n)} aria-label="Next review">
            <Icon icon={ChevronRight} />
          </button>
        </div>
      ) : null}
    </div>
  )
}
