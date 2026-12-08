import { notFound } from 'next/navigation'
import { MessageCircle, Navigation, TriangleAlert } from 'lucide-react'
import { Badge, Banner, Card, Icon, buttonClasses } from '@opc/ui'
import { formatCents } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { RELEASE_REASONS, loadShiftDetail } from '@/lib/walkerShift'
import {
  SERVICE_WORDS,
  SIZE_WORDS,
  localDay,
  minutesWords,
  untilWords,
  when,
} from '@/lib/walkerFormat'
import { ClaimButton } from '@/components/walker/ClaimButton'
import { ReleaseButton } from '@/components/walker/ReleaseButton'
import { WalkRunner } from '@/components/walker/WalkRunner'
import { FavoriteButton, PageHead, PayBreakdownView } from '@/components/walker/WalkerParts'
import { AddToCalendar } from '@/components/schedule/AddToCalendar'
import { listThreads } from '@/server/chat'

export const metadata = { title: 'Walk details' }

const RUN_WINDOW_MS = 3 * 3_600_000

const ACCESS_WORDS: Record<string, string> = {
  owner_home: 'The owner lets you in',
  key_hidden: 'Hidden key',
  lockbox: 'Lockbox',
  smart_lock: 'Smart lock',
  garage_code: 'Garage code',
  door_code: 'Door code',
  other: 'See the notes',
}
const NOTE_WORDS: Record<string, string> = {
  parking: 'Parking',
  pet_location: 'Where the dog waits',
  leash: 'Leash',
  waste_bags: 'Waste bags',
  water_food: 'Water and food',
  other_pets: 'Other pets',
}
const LEASH_WORDS: Record<string, string> = {
  loose: 'Walks on a loose leash',
  pulls: 'Pulls on the leash',
  reactive: 'Reactive on the leash',
}

/**
 * W-04 shift detail (walker_shift_detail). An open walk shows the area only. Once it is theirs the
 * address, the access method and the dog notes appear; door codes and keys show only on the live walk
 * screen, which the app handles.
 */
export default async function ShiftDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireRole('walker')
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const cfg = await getConfig()
  const now = new Date()
  const d = await loadShiftDetail(s.userId, id, cfg, now)
  if (!d) notFound()

  if (d.kind === 'past')
    return (
      <>
        <PageHead
          title="Walk details"
          lead="This walk ended more than a day ago, so the address and home details are no longer shown."
        />
        {s.role === 'admin' ? null : (
          <a href={`/walker/earnings/${id}`} className={buttonClasses('primary', 'lg')}>
            See the pay for this walk
          </a>
        )}
      </>
    )

  if (d.kind === 'open') {
    const o = d.shift
    return (
      <>
        <PageHead
          title={SERVICE_WORDS[o.serviceCode] ?? o.serviceName}
          lead={`${when(o.start, now)} (${untilWords(o.start, now)})`}
        />
        <Card className="flex flex-col gap-sm">
          <p className="text-body">
            {o.area || 'Oakwood'}
            {o.distanceMiles != null ? `, ${o.distanceMiles.toFixed(1)} miles from you` : ''}
          </p>
          <p className="text-small text-secondary">
            The street address shows once the walk is yours.
          </p>
          <p className="text-body">
            {o.dogCount} {o.dogCount === 1 ? 'dog' : 'dogs'}:{' '}
            {o.dogSizes.map((z) => SIZE_WORDS[z]).join(', ')}
          </p>
          <p className="text-body">
            {o.durationMin}-minute walk, paid for {minutesWords(o.walkerMinutes)}
          </p>
          <div className="flex flex-wrap gap-xs">
            {o.biteHistory ? (
              <Badge tone="danger" icon={TriangleAlert}>
                Bite history
              </Badge>
            ) : null}
            {o.reactiveTo.length ? (
              <Badge tone="warning" icon={TriangleAlert}>
                Reactive to {o.reactiveTo.join(', ')}
              </Badge>
            ) : null}
            {o.ratingAvg != null ? (
              <Badge>{`Walkers rate this dog ${o.ratingAvg.toFixed(1)} of 5`}</Badge>
            ) : null}
          </div>
          {o.recentNotes.length ? (
            <div className="flex flex-col gap-xs">
              <h2 className="text-body font-bold">What other walkers said</h2>
              <ul className="list-disc pl-lg text-small">
                {o.recentNotes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
        {o.rising ? (
          <Banner tone="info">
            The pay on this walk is still rising as the start gets closer. Claiming now locks
            today’s rate.
          </Banner>
        ) : null}
        <PayBreakdownView b={d.breakdown} locked={false} />
        <div className="flex flex-wrap items-center gap-sm">
          <ClaimButton shiftId={o.id} pay={formatCents(o.payCents)} />
          <FavoriteButton shiftId={o.id} on={o.favorite} />
        </div>
      </>
    )
  }

  const m = d
  // The business owner walking their own clients earns no walker pay and has no strikes.
  const owner = s.role === 'admin'
  const hoursFree = cfg.penalties.lateCancelHours
  const addressLine = [m.address.address1, m.address.city, m.address.zip].filter(Boolean).join(', ')
  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addressLine)}`
  const live = ['arrived', 'walking', 'dropping_off'].includes(m.state)
  // The walk controls open a few hours ahead, so a walker can check in early on a tight day.
  const runnable =
    live || (m.state === 'claimed' && m.start.getTime() - now.getTime() < RUN_WINDOW_MS)
  const thread = (await listThreads(s)).find((t) => t.shiftId === m.id)
  return (
    <>
      <PageHead title={m.serviceName} lead={`${when(m.start, now)} (${untilWords(m.start, now)})`}>
        {m.state !== 'claimed' || (m.claimSource === 'auto_book' && !owner) ? (
          <div className="flex flex-wrap gap-xs">
            {m.state !== 'claimed' ? (
              <Badge tone="accent">
                {m.state === 'complete'
                  ? 'Done'
                  : m.state === 'cancelled'
                    ? 'Cancelled'
                    : 'In progress'}
              </Badge>
            ) : null}
            {m.claimSource === 'auto_book' && !owner ? <Badge>Auto-booked for you</Badge> : null}
          </div>
        ) : null}
      </PageHead>
      {runnable ? (
        <WalkRunner
          shiftId={m.id}
          state={m.state as 'claimed' | 'arrived' | 'walking' | 'dropping_off'}
          dogs={m.dogs.map((x) => ({ id: x.id, name: x.name }))}
          arrivedAt={m.walk.arrivedAt}
          halfwayDueAt={m.walk.halfwayDueAt}
          halfwayDoneAt={m.walk.halfwayDoneAt}
          routeChosen={m.walk.routeChosen}
          directionsUrl={directionsUrl}
        />
      ) : m.state === 'claimed' ? (
        <Banner tone="info">
          The check-in and walk buttons appear here 3 hours before the start.
        </Banner>
      ) : null}
      <Card as="section" aria-labelledby="where-h" className="flex flex-col gap-sm">
        <h2 id="where-h" className="text-heading">
          Where
        </h2>
        <address className="not-italic text-body">
          {m.address.address1}
          {m.address.address2 ? `, ${m.address.address2}` : ''}
          <br />
          {m.address.city} {m.address.zip}
        </address>
        {m.ownerFirstName ? (
          <p className="text-small text-secondary">
            {owner ? 'Client' : 'Owner'}: {m.ownerFirstName}
          </p>
        ) : null}
        <div
          className={
            !runnable && thread
              ? 'grid grid-cols-2 gap-sm'
              : 'grid grid-cols-1 gap-sm sm:grid-cols-2'
          }
        >
          {runnable ? null : (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClasses('secondary', 'lg', true)}
            >
              <Icon icon={Navigation} /> Directions
            </a>
          )}
          {thread ? (
            <a
              href={`/walker/messages?thread=${thread.id}`}
              className={buttonClasses('secondary', 'lg', true)}
            >
              <Icon icon={MessageCircle} />{' '}
              {thread.isOpen ? `Message ${m.ownerFirstName ?? 'the owner'}` : 'See messages'}
            </a>
          ) : null}
        </div>
        {m.state === 'claimed' && m.start > now && !runnable ? (
          <AddToCalendar
            shiftId={m.id}
            start={m.start}
            durationMin={m.durationMin}
            summary={`${m.serviceName}${m.dogs.length ? ` with ${m.dogs.map((d) => d.name).join(' and ')}` : ''}`}
            location={addressLine}
            description="Oakwood Pet Care. Entry details are in the app."
            subscribeHref="/walker/calendar"
          />
        ) : null}
        <a
          href={`/walker/route?date=${localDay(m.start)}`}
          className="inline-flex min-h-tap items-center text-body underline underline-offset-4"
        >
          See this day's route and drive times
        </a>
        <p className="text-body">
          <span className="font-bold">Getting in: </span>
          {ACCESS_WORDS[m.accessMethod ?? 'other'] ?? 'See the notes'}
        </p>
        <p className="text-small text-secondary">
          {runnable
            ? 'Tap Show how to get in, above, for codes and key spots.'
            : 'Codes and key spots show in the walk controls above, from 3 hours before the start.'}
        </p>
        {m.accessNotes ? (
          <dl className="grid grid-cols-1 gap-xs md:grid-cols-2">
            {Object.entries(m.accessNotes)
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="text-small font-bold">{NOTE_WORDS[k] ?? k}</dt>
                  <dd className="text-body">{v}</dd>
                </div>
              ))}
          </dl>
        ) : null}
      </Card>

      <section aria-labelledby="dogs-h" className="flex flex-col gap-sm">
        <h2 id="dogs-h" className="text-heading">
          {m.dogs.length === 1 ? 'The dog' : 'The dogs'}
        </h2>
        <ul className="flex flex-col gap-sm">
          {m.dogs.map((dog) => (
            <Card as="li" key={dog.id} className="flex flex-col gap-xs">
              <p className="text-heading">{dog.name}</p>
              <p className="text-small text-secondary">
                {[dog.breed, dog.sizeClass ? SIZE_WORDS[dog.sizeClass] : null]
                  .filter(Boolean)
                  .join(', ')}
              </p>
              <div className="flex flex-wrap gap-xs">
                {dog.biteHistory ? (
                  <Badge tone="danger" icon={TriangleAlert}>
                    Bite history
                  </Badge>
                ) : null}
                {dog.reactiveTo.length ? (
                  <Badge tone="warning" icon={TriangleAlert}>
                    Reactive to {dog.reactiveTo.join(', ')}
                  </Badge>
                ) : null}
                {dog.leashBehavior ? (
                  <Badge>{LEASH_WORDS[dog.leashBehavior] ?? dog.leashBehavior}</Badge>
                ) : null}
                {dog.goodWithKids === 'no' ? (
                  <Badge tone="warning" icon={TriangleAlert}>
                    Not good with kids
                  </Badge>
                ) : dog.goodWithKids === 'yes' ? (
                  <Badge>Good with kids</Badge>
                ) : null}
              </div>
              {dog.specialInstructions ? (
                <p className="text-body">{dog.specialInstructions}</p>
              ) : null}
              {dog.medications ? (
                <p className="text-small">Medications: {dog.medications}</p>
              ) : null}
            </Card>
          ))}
        </ul>
      </section>

      {owner ? null : <PayBreakdownView b={m.breakdown} locked />}

      {owner && m.state === 'claimed' ? (
        <p className="text-small text-secondary">
          Need to move or cancel this walk? Do it for the client from the{' '}
          <a href="/admin/schedule" className="underline underline-offset-4">
            admin schedule
          </a>
          , so they are told and refunded the right way.
        </p>
      ) : null}
      {m.release && !owner ? (
        <section aria-labelledby="release-h" className="flex flex-col gap-sm">
          <h2 id="release-h" className="text-heading">
            Can’t make it?
          </h2>
          <p className="text-body text-secondary">
            Releasing more than {hoursFree} hours ahead is free. Later than that costs{' '}
            {formatCents(cfg.penalties.lateCancelCents)} and 1 strike, unless someone else claims it
            at least {cfg.penalties.waiverHoursBeforeStart} hours before the start.
          </p>
          <ReleaseButton
            shiftId={m.id}
            reasons={RELEASE_REASONS.map((r) => ({ value: r.value, label: r.label }))}
            quote={{
              penalized: m.release.penalized,
              deduction: formatCents(m.release.deductionCents || cfg.penalties.lateCancelCents),
              waiverHours: m.release.waiverHours,
              weatherHold: m.release.weatherHold,
              freeHours: hoursFree,
              until: untilWords(m.start, now),
            }}
          />
        </section>
      ) : null}
    </>
  )
}
