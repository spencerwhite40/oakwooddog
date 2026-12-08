import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { PhotoEditor, PhotoUploader, TestimonialForm, TestimonialRowActions } from '@/components/admin/SitePhotoUploader'
import { PLACEMENTS, PLACEMENT_INFO, listSitePhotos, listTestimonials } from '@/server/siteMedia'

export const metadata: Metadata = { title: 'Site photos and reviews', robots: { index: false } }

/** The public site's photos and client words. Works from a phone: pick photos straight from the camera roll. */
export default async function SiteMediaAdmin({ searchParams }: { searchParams: Promise<{ place?: string }> }) {
  await requireAdmin()
  const { place } = await searchParams
  const initial = (PLACEMENTS as readonly string[]).includes(place ?? '') ? place! : 'gallery'
  const [photos, quotes] = await Promise.all([listSitePhotos({ all: true }), listTestimonials({ all: true })])
  const placements = PLACEMENTS.map((p) => ({ value: p, ...PLACEMENT_INFO[p] }))
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Site photos and reviews</h1>
        <p className="text-body text-secondary">
          Photos and client words for the public website. Changes show on the site straight away. Photos are resized before they upload, so a full camera roll is fine.
        </p>
      </div>

      <Card as="section" id="upload" aria-labelledby="up-h" className="flex scroll-mt-lg flex-col gap-md">
        <h2 id="up-h" className="text-heading">
          Add photos
        </h2>
        <PhotoUploader key={initial} placements={placements} initial={initial} />
      </Card>

      {PLACEMENTS.map((p) => {
        const list = photos.filter((x) => x.placement === p)
        return (
          <section key={p} aria-labelledby={`pl-${p}`} className="flex flex-col gap-sm">
            <div className="flex flex-col gap-xs">
              <h2 id={`pl-${p}`} className="text-heading">
                {PLACEMENT_INFO[p].label} <span className="text-small font-normal text-secondary">({list.filter((x) => x.published).length} showing)</span>
              </h2>
              <p className="text-small text-secondary">{PLACEMENT_INFO[p].help}</p>
            </div>
            {list.length ? (
              <ul className="grid grid-cols-1 gap-md sm:grid-cols-2 lg:grid-cols-3">
                {list.map((ph, i) => (
                  <PhotoEditor key={ph.id} photo={ph} placements={placements} first={i === 0} last={i === list.length - 1} />
                ))}
              </ul>
            ) : (
              <p className="flex flex-wrap items-center gap-x-sm text-small text-secondary">
                No photo yet. The site shows the crest here until you add one.
                <a href={`/admin/site?place=${p}#upload`} className="inline-flex min-h-tap items-center font-semibold text-primary underline underline-offset-4">
                  Add a photo here
                </a>
              </p>
            )}
          </section>
        )
      })}

      <Card as="section" aria-labelledby="q-h" className="flex flex-col gap-md">
        <div className="flex flex-col gap-xs">
          <h2 id="q-h" className="text-heading">
            Client reviews
          </h2>
          <p className="text-small text-secondary">Real words from real clients, with their permission. They scroll on the home page with their dog’s photo.</p>
        </div>
        {quotes.length ? (
          <ul className="flex flex-col gap-sm">
            {quotes.map((q) => (
              <li key={q.id} className="flex flex-col gap-sm rounded-card border border-default p-md sm:flex-row sm:items-start sm:justify-between">
                <div className="flex flex-col gap-xs">
                  <p className="font-serif text-body italic">&ldquo;{q.quote}&rdquo;</p>
                  <p className="text-small text-secondary">
                    {q.name}
                    {q.detail ? `, ${q.detail}` : ''}
                    {q.published ? '' : ' (hidden)'}
                  </p>
                </div>
                <TestimonialRowActions id={q.id} published={q.published} />
              </li>
            ))}
          </ul>
        ) : null}
        <TestimonialForm photos={photos.map((p) => ({ id: p.id, label: `${PLACEMENT_INFO[p.placement].label}: ${p.caption || p.alt || 'untitled photo'}` }))} />
      </Card>
    </>
  )
}
