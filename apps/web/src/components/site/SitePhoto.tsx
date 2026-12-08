import { Monogram, cx } from '@opc/ui'
import type { SitePhoto as Photo } from '@/server/siteMedia'

type Shape = 'portrait' | 'photo' | 'wide' | 'square' | 'arch'

const shapeClass: Record<Shape, string> = {
  portrait: 'aspect-portrait rounded-card',
  photo: 'aspect-photo rounded-card',
  wide: 'aspect-wide rounded-card',
  square: 'aspect-square rounded-card',
  // An arched window: the house frame for photos beside text.
  arch: 'aspect-portrait rounded-t-full rounded-b-card',
}

/**
 * A site photo in the house frame: a fine gold keyline set inside the edge. Until the owner adds a photo
 * (Admin, Site photos and reviews) the frame holds a navy plate with the crest, so the page never shows a hole.
 */
export function SitePhoto({
  photo,
  shape = 'photo',
  className,
  priority = false,
  sizes = '(min-width: 768px) 50vw, 100vw',
  label,
  whenEmpty = 'plate',
}: {
  photo: Photo | null | undefined
  shape?: Shape
  className?: string
  priority?: boolean
  sizes?: string
  /** What the empty frame is for, shown only outside production. */
  label?: string
  /**
   * Without a photo: 'plate' keeps the navy crest plate, 'desktop' keeps it on wide screens only (on a
   * phone a tall empty plate would fill the screen), and 'hide' leaves nothing, so the text stands alone.
   */
  whenEmpty?: 'plate' | 'desktop' | 'hide'
}) {
  if (!photo && whenEmpty === 'hide') return null
  return (
    <figure className={cx('relative m-0 overflow-hidden bg-inverse', shapeClass[shape], !photo && whenEmpty === 'desktop' && 'max-md:hidden', className)}>
      {photo ? (
        // Our own route serves the resized original; next/image would only re-encode it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photo.url}
          alt={photo.alt}
          width={photo.width}
          height={photo.height}
          sizes={sizes}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-sm bg-inverse" role="presentation">
          <Monogram size="lg" className="opacity-60" />
          {label && process.env.APP_ENV !== 'production' ? <span className="text-caption uppercase tracking-widest text-accent opacity-70">Photo: {label}</span> : null}
        </div>
      )}
      <span aria-hidden="true" className={cx('pointer-events-none absolute inset-sm border border-accent opacity-60', shape === 'arch' ? 'rounded-t-full rounded-b-control' : 'rounded-control')} />
    </figure>
  )
}
