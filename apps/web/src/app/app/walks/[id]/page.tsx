import { notFound } from 'next/navigation'
import { formatCents, localDate } from '@opc/core'
import { Avatar, Banner, Card, PriceLine, RatingStars, Receipt, StatusBadge, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { dogList } from '@/lib/format'
import { loadWalk } from '@/server/ownerWalks'
import { PhotoStrip } from '@/components/walks/PhotoStrip'
import { RateWalk } from '@/components/walks/RateWalk'
import { RouteMap } from '@/components/walks/RouteMap'
import { env } from '@/lib/env'
import { WalkActions } from '@/components/walks/WalkActions'
import { WalkSteps } from '@/components/walks/WalkSteps'
import { AddToCalendar } from '@/components/schedule/AddToCalendar'
import { badgeFor, clock, distanceWords, durationWords, longDay } from '@/components/walks/words'
import { currentStep } from '@/server/ownerWalks'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Walk' }

/** O-05 Walk report: route, stats, photos (P-09), the walker's note, price, rating (P-04) and rebook. Another household's walk is a 404. */
export default async function WalkPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireRole('owner')
  const { id } = await params
  const w = await loadWalk(s, id)
  if (!w) notFound()
  const dogs = dogList(w.dogNames)
  const b = badgeFor(w.state, w.onHold)
  const walker = w.walker?.firstName ?? null
  const active = ['arrived', 'walking', 'dropping_off'].includes(w.state)
  const rebook = `/app/book?service=${w.serviceCode}&dogs=${w.dogIds.join(',')}`
  const points = (w.summary?.points ?? []).map(([lat, lng]) => ({ lat, lng }))
  return (
    <>
      <header className="flex flex-col gap-sm">
        <a href="/app/walks" className="min-h-tap text-small underline underline-offset-4">
          All walks
        </a>
        <p className="text-label uppercase text-secondary">{dogs}</p>
        <h1 className="font-serif text-title">{longDay(w.start)}</h1>
        <div className="flex flex-wrap items-center gap-sm">
          <StatusBadge status={b.status} label={b.label} />
          <span className="text-body">
            {w.serviceName} at {clock(w.start)}
          </span>
        </div>
        {walker && w.state !== 'no_show' && w.state !== 'cancelled' ? (
          <div className="flex items-center gap-sm">
            <Avatar name={walker} />
            <span className="text-body">{w.state === 'complete' ? `Walked by ${walker}` : `Your walker: ${walker}`}</span>
          </div>
        ) : null}
        {(w.state === 'open' || w.state === 'claimed') && new Date(w.start) > new Date() ? (
          <AddToCalendar
            shiftId={w.id}
            start={new Date(w.start)}
            durationMin={w.durationMin}
            summary={`${w.serviceName}: ${dogs}`}
            description={`Oakwood Pet Care. Change or cancel in the app: /app/walks/${w.id}`}
            subscribeHref="/app/walks/calendar"
          />
        ) : null}
      </header>

      {w.onHold ? (
        <Banner tone="warning" title="Weather hold" action={<a href={`/app/walks/${w.id}/hold`} className={buttonClasses('secondary')}>Choose what happens</a>}>
          This walk is on hold for the weather.
        </Banner>
      ) : null}
      {active ? (
        <Banner tone="info" title="This walk is under way" action={<a href={`/app/walks/${w.id}/live`} className={buttonClasses('primary')}>Follow the walk</a>}>
          See where {walker ?? 'your walker'} is and the photos as they come in.
        </Banner>
      ) : null}

      {w.state === 'complete' || w.summary ? (
        <section aria-labelledby="route" className="flex flex-col gap-sm">
          <h2 id="route" className="text-heading">
            Route
          </h2>
          <RouteMap points={points} home={w.home} label={`Route of ${dogs}'s walk`} mapToken={env().MAPBOX_PUBLIC_TOKEN ?? null} />
          <dl className="grid grid-cols-2 gap-sm md:grid-cols-4">
            <Stat label="Duration" value={w.summary ? durationWords(w.summary.durationS) : 'Not recorded'} />
            <Stat label="Distance" value={w.summary ? distanceWords(w.summary.distanceM) : 'Not recorded'} />
            <Stat label="Started" value={w.startedAt ? clock(w.startedAt) : 'Not recorded'} />
            <Stat label="Ended" value={w.endedAt ? clock(w.endedAt) : 'Not recorded'} />
          </dl>
          {w.summary?.gpsGaps ? <p className="text-small text-secondary">The phone lost its signal for part of the walk, so the line has gaps.</p> : null}
        </section>
      ) : null}

      {w.state === 'no_show' ? (
        <Banner tone="warning" title="We missed this walk" action={<a href="/app/credit" className={buttonClasses('secondary')}>See your credit</a>}>
          We are sorry. The full price went to your credit, and you can send it back to your card from Credit.
        </Banner>
      ) : null}

      {w.state !== 'open' && w.state !== 'cancelled' && w.state !== 'no_show' ? (
        <Card>
          <WalkSteps steps={w.steps} current={currentStep(w.steps, w.state)} state={w.state} />
        </Card>
      ) : null}

      {w.photos.length ? (
        <section aria-labelledby="photos" className="flex flex-col gap-sm">
          <h2 id="photos" className="text-heading">
            Photos
          </h2>
          <PhotoStrip photos={w.photos} dogNames={dogs} />
        </section>
      ) : null}

      {w.walkerNote ? (
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">A note from {walker ?? 'your walker'}</h2>
          <p className="text-body">{w.walkerNote}</p>
        </Card>
      ) : null}

      <section aria-labelledby="price" className="flex flex-col gap-sm">
        <h2 id="price" className="text-heading">
          Price
        </h2>
        <Receipt>
          {w.order && w.order.lines.length ? (
            w.order.lines.map((l, i) => <PriceLine key={i} label={l.description} cents={Math.abs(l.amountCents)} variant={l.amountCents < 0 ? 'discount' : 'default'} />)
          ) : (
            <PriceLine label={w.serviceName} cents={w.priceCents} />
          )}
          {w.ownerFeeCents ? <PriceLine label="Change fee" cents={w.ownerFeeCents} /> : null}
          <PriceLine label="Walk total" cents={w.priceCents} variant="total" />
        </Receipt>
        {w.state === 'cancelled' ? (
          <p className="text-body">
            Cancelled.{w.cancelFeeCents ? ` Fee kept: ${formatCents(w.cancelFeeCents)}.` : ' No fee.'}
            {w.cancelCreditCents ? ` ${formatCents(w.cancelCreditCents)} went to your credit.` : ''}
            {w.cancelRefundCents ? ` ${formatCents(w.cancelRefundCents)} went back to your card.` : ''}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-md">
          {w.order?.receiptUrl ? (
            <a href={w.order.receiptUrl} className="min-h-tap text-body underline underline-offset-4">
              Download receipt
            </a>
          ) : null}
          <a href="/app/billing" className="min-h-tap text-body underline underline-offset-4">
            Billing and receipts
          </a>
        </div>
      </section>

      {w.rating ? (
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">Your rating</h2>
          <RatingStars value={w.rating.stars} label="Your rating" />
          {w.rating.tags.length ? <p className="text-small text-secondary">{w.rating.tags.map((t) => t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())).join(', ')}</p> : null}
        </Card>
      ) : w.canRate && !w.ratingSkipped ? (
        <RateWalk shiftId={w.id} walkerName={walker ?? 'your walker'} showSkip />
      ) : w.canRate ? (
        <details className="rounded-card border border-default bg-surface p-md">
          <summary className="min-h-tap cursor-pointer text-body">Rate this walk</summary>
          <RateWalk shiftId={w.id} walkerName={walker ?? 'your walker'} showSkip={false} />
        </details>
      ) : null}

      <Card as="section" aria-labelledby="manage" className="flex flex-col gap-md">
        <h2 id="manage" className="text-heading">
          {w.canChange ? 'Need a change?' : 'Book it again'}
        </h2>
        {w.canChange && w.cancel ? (
          <WalkActions
            walk={{ shiftId: w.id, label: `${longDay(w.start)} at ${clock(w.start)}`, dogNames: dogs, walkerAssigned: w.state === 'claimed' }}
            preview={w.cancel}
            defaultDate={localDate(new Date(w.start), 'America/New_York')}
          />
        ) : (
          <div>
            <a href={rebook} className={buttonClasses('primary')}>
              Book this walk again
            </a>
          </div>
        )}
        <ul className="flex flex-col border-t border-default pt-xs">
          {w.canChange ? (
            <li>
              <a href={rebook} className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
                Book another walk like this
              </a>
            </li>
          ) : null}
          {w.threadId ? (
            <li>
              <a href={`/app/messages?thread=${w.threadId}`} className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
                Message {walker ?? 'your walker'}
              </a>
            </li>
          ) : null}
          <li>
            <a href="/app/help/contact?topic=walk" className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
              Report a problem with this walk
            </a>
          </li>
        </ul>
      </Card>
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-card border border-default bg-surface p-sm">
      <dt className="text-label uppercase text-secondary">{label}</dt>
      <dd className="text-body font-bold">{value}</dd>
    </div>
  )
}
