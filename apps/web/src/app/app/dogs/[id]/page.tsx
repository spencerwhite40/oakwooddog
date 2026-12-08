import { notFound } from 'next/navigation'
import { Banner, Card } from '@opc/ui'
import { SIZE_WORDS } from '@opc/core/schemas'
import { requireRole } from '@/lib/auth'
import { WALK_STATE_WORDS, walkWhen } from '@/lib/format'
import { loadDogProfile } from '@/server/dogs'
import { ArchiveButton } from '@/components/dogs/ArchiveButton'
import { DogFiles } from '@/components/dogs/DogFiles'
import { DogProfileTabs } from '@/components/dogs/DogProfile'
import { ageWords } from '@/components/dogs/forms'

export const metadata = { title: 'Dog profile' }

/** O-09 dog profile (WP-2.3, WP-2.4): photos, then About, Care notes, Medical and Walk history. */
export default async function DogProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const s = await requireRole('owner')
  // Row-level security plus the household check: another household's dog reads as not found.
  const p = await loadDogProfile(s.userId, id)
  if (!p) notFound()
  const { dog } = p
  const photos = p.files.filter((f) => f.kind === 'photo')
  const cover = photos[0]
  const meta = [dog.breed, dog.sizeClass ? SIZE_WORDS[dog.sizeClass] : null, ageWords(dog.birthDate)].filter(Boolean).join(', ')
  const history = p.history.map((h) => ({
    id: h.id,
    when: walkWhen(h.start),
    stateWord: WALK_STATE_WORDS[h.state] ?? h.state,
    serviceName: h.serviceName,
    walkerFirstName: h.walkerFirstName,
  }))

  return (
    <>
      <a href="/app/dogs" className="flex min-h-tap items-center self-start text-small underline underline-offset-4">
        All dogs
      </a>
      <div className="flex flex-col gap-md sm:flex-row sm:items-center">
        {cover && !cover.isPdf ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, not a static asset
          <img src={cover.url} alt={`Photo of ${dog.name}`} className="size-2xl shrink-0 rounded-full bg-accent-tint object-cover text-transparent" />
        ) : null}
        <div className="flex flex-1 flex-col gap-xs">
          <h1 className="font-serif text-title">{dog.name}</h1>
          {meta ? <p className="text-body text-secondary">{meta}</p> : null}
        </div>
        {/* Restoring is the main thing to do on an archived profile; archiving lives at the foot of the page. */}
        {dog.archived ? <ArchiveButton dogId={dog.id} dogName={dog.name} archived /> : null}
      </div>

      {dog.archived ? (
        <Banner tone="info" title={`${dog.name} is archived`}>
          Restore the profile to edit it or book walks again.
        </Banner>
      ) : (
        <>
          <p className="text-small text-secondary">Your walker sees every change you save here.</p>
          <Card className="flex flex-col gap-md">
            <h2 className="font-serif text-heading">Photos</h2>
            <DogFiles dogId={dog.id} dogName={dog.name} kind="photo" files={photos} />
          </Card>
        </>
      )}

      <DogProfileTabs dog={dog} files={p.files} history={history} vaccinesOk={p.vaccinesOk} />

      {!dog.archived ? (
        <div className="flex flex-col gap-xs border-t border-default pt-lg">
          <p className="text-small text-secondary">No longer with you? Archiving hides {dog.name} from booking and keeps their walk history.</p>
          <div>
            <ArchiveButton dogId={dog.id} dogName={dog.name} archived={false} />
          </div>
        </div>
      ) : null}
    </>
  )
}
