import { Badge, Banner, PhotoCard } from '@opc/ui'
import { SIZE_WORDS } from '@opc/core/schemas'
import { requireRole } from '@/lib/auth'
import { loadDogsPage } from '@/server/dogs'
import { AddDogTile } from '@/components/dogs/AddDogDialog'
import { ArchiveButton } from '@/components/dogs/ArchiveButton'
import { ageWords } from '@/components/dogs/forms'

export const metadata = { title: 'Dogs' }

/** O-08 Dogs (WP-2.3): a card per dog with vaccine and medical flags, an add tile, and archived dogs to restore. */
export default async function DogsPage() {
  const s = await requireRole('owner')
  const page = await loadDogsPage(s.userId)
  if (!page) {
    return <Banner tone="error" title="We could not find your household">Sign out and back in, or contact us and we will sort it out.</Banner>
  }
  const full = page.active.length >= page.limit
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Your dogs</h1>
        <p className="max-w-prose text-body text-secondary">Walkers read these profiles before every walk. Each visit can include up to 2 dogs.</p>
      </div>

      <ul className="grid gap-md sm:grid-cols-2 lg:grid-cols-3" aria-label="Active dogs">
        {page.active.map((c) => {
          const meta = [c.dog.breed, c.dog.sizeClass ? SIZE_WORDS[c.dog.sizeClass] : null, ageWords(c.dog.birthDate)].filter(Boolean).join(', ')
          return (
            <li key={c.dog.id}>
              <PhotoCard
                href={`/app/dogs/${c.dog.id}`}
                src={c.photoUrl ?? undefined}
                alt={`Photo of ${c.dog.name}`}
                title={c.dog.name}
                meta={meta || undefined}
                badge={
                  <span className="flex flex-wrap gap-xs">
                    <Badge tone={c.vaccinesOk ? 'success' : 'warning'}>{c.vaccinesOk ? 'Vaccines on file' : 'Vaccine record needed'}</Badge>
                    {c.medicalNotes ? <Badge tone="accent">Medical notes</Badge> : null}
                  </span>
                }
              >
                {c.photoCount < 3 ? (
                  <p className="text-small text-secondary">
                    {c.photoCount} of 3 photos. Add {3 - c.photoCount} more before booking.
                  </p>
                ) : null}
              </PhotoCard>
            </li>
          )
        })}
        <li>
          <AddDogTile disabled={full} limit={page.limit} />
        </li>
      </ul>

      {page.archived.length ? (
        <section aria-labelledby="archived" className="flex flex-col gap-sm">
          <h2 id="archived" className="text-heading">
            Archived
          </h2>
          <p className="text-small text-secondary">Archived dogs keep their walk history. Restore one to book for them again.</p>
          <ul className="flex flex-col gap-sm">
            {page.archived.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-sm rounded-card border border-default bg-surface p-md">
                <a href={`/app/dogs/${d.id}`} className="flex min-h-tap items-center text-body font-bold underline underline-offset-4">
                  {d.name}
                </a>
                <ArchiveButton dogId={d.id} dogName={d.name} archived />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  )
}
