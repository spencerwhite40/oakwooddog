import Link from 'next/link'
import { notFound } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Banner, Card, PriceLine, Receipt, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { clockFromHHMM, dogList, shortDate, walkWhen } from '@/lib/format'
import { loadConfirmation } from '@/server/booking'
import { loadPlans } from '@/server/plans'
import { AddToCalendar } from '@/components/schedule/AddToCalendar'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Booked' }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const clock = clockFromHHMM
/** O-03 Booking confirmed: who and when, what was paid, what happens next, calendar, and home access. */
export default async function BookedPage({ searchParams }: { searchParams: Promise<{ order?: string; plan?: string }> }) {
  const s = await requireRole('owner')
  const sp = await searchParams
  const cfg = await getConfig()
  const conf = sp.order ? await loadConfirmation(s, sp.order) : null
  const plan = sp.plan ? (await loadPlans(s)).find((p) => p.id === sp.plan) ?? null : null
  if (!conf && !plan) notFound()

  const dogs = conf?.dogNames.length ? conf.dogNames : (plan?.visits[0]?.dogNames ?? [])
  const minutes = conf?.serviceCode ? cfg.prices[conf.serviceCode].minutes : 30
  const hasHomeAccess = conf?.hasHomeAccess ?? true
  const stay = conf?.serviceCode === 'dropin30' || conf?.serviceCode === 'overnight'
  const many = (conf?.visits.length ?? 0) > 1

  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">{plan ? 'Your plan is set' : 'You are booked'}</h1>
        <p className="text-body text-secondary">We sent a receipt to your email. You can change or cancel from your walks page.</p>
      </div>

      {conf && many ? (
        <Card className="flex flex-col gap-sm">
          <p className="text-heading">
            {conf.serviceName} for {dogList(dogs)}
          </p>
          <p className="text-body text-secondary">
            {conf.visits.length} {conf.serviceCode === 'overnight' ? 'nights' : 'visits'}, {walkWhen(conf.visits[0]!.start)} to {walkWhen(conf.visits.at(-1)!.start)}
          </p>
          <ul className="flex flex-col gap-xs">
            {conf.visits.slice(0, 12).map((v) => (
              <li key={v.id}>
                <Link href={`/app/walks/${v.id}`} className="text-body underline">
                  {walkWhen(v.start)}
                </Link>
              </li>
            ))}
            {conf.visits.length > 12 ? <li className="text-small text-secondary">and {conf.visits.length - 12} more on your walks page</li> : null}
          </ul>
          <Link href="/app/walks/calendar" className={buttonClasses('secondary')}>
            Add them all to my calendar
          </Link>
        </Card>
      ) : null}

      {conf?.start && !many ? (
        <Card className="flex flex-col gap-sm">
          <p className="text-heading">
            {dogList(dogs)}, {walkWhen(conf.start)}
          </p>
          <p className="text-body text-secondary">{conf.serviceName}</p>
          {conf.shiftId ? (
            <AddToCalendar
              shiftId={conf.shiftId}
              start={new Date(conf.start)}
              durationMin={minutes}
              summary={`${conf.serviceName}: ${dogList(dogs)}`}
              description="Oakwood Pet Care. Change or cancel in the app under Walks."
              subscribeHref="/app/walks/calendar"
            />
          ) : null}
          <div className="flex flex-wrap gap-sm">
            {conf.shiftId ? (
              <Link href={`/app/walks/${conf.shiftId}`} className={buttonClasses('ghost')}>
                See this walk
              </Link>
            ) : null}
          </div>
        </Card>
      ) : null}

      {plan ? (
        <Card className="flex flex-col gap-sm">
          <p className="text-heading">Every week</p>
          <ul className="flex flex-col gap-xs">
            {plan.visits.map((v) => (
              <li key={v.id} className="text-body">
                {DAYS[v.weekday]} at {clock(v.startLocalTime)}: {v.service} with {dogList(v.dogNames)}
              </li>
            ))}
          </ul>
          <p className="text-body">
            {formatCents(plan.weeklyCents)} a week. The 4-week minimum runs until {shortDate(plan.minEndOn)}.
            {plan.nextChargeOn ? ` We charge the next week on ${shortDate(plan.nextChargeOn)} at 6 p.m.` : ''}
          </p>
          <div className="flex flex-wrap gap-sm">
            <Link href="/app/walks/calendar" className={buttonClasses('secondary')}>
              Add every walk to my calendar
            </Link>
            <Link href="/app/plans" className={buttonClasses('ghost')}>
              See your plan
            </Link>
          </div>
        </Card>
      ) : null}

      {conf ? (
        <section aria-labelledby="paid" className="flex flex-col gap-sm">
          <h2 id="paid" className="text-heading">
            What you paid
          </h2>
          <Receipt label="Receipt">
            {conf.lines.map((l, i) => (
              <PriceLine key={i} label={l.description} cents={Math.abs(l.amountCents)} variant={l.amountCents < 0 ? 'discount' : 'default'} />
            ))}
            <PriceLine label="Total" cents={conf.amountCents} variant="total" />
            {conf.creditCents > 0 ? <PriceLine label="Credit applied" cents={conf.creditCents} variant="credit" /> : null}
            {conf.creditCents > 0 ? <PriceLine label="Charged to your card" cents={conf.cardCents} /> : null}
          </Receipt>
        </section>
      ) : null}

      <section aria-labelledby="next" className="flex flex-col gap-sm">
        <h2 id="next" className="text-heading">
          What happens next
        </h2>
        <ol className="flex list-decimal flex-col gap-xs pl-lg text-body">
          <li>
            {cfg.solo.enabled
              ? 'You get a confirmation by email with everything on this page.'
              : `We confirm your ${stay ? 'sitter' : 'walker'} and tell you who it is.`}
          </li>
          <li>Plans change: move or cancel from Walks, free up to {cfg.cancellation.freeHours} hours before.</li>
          <li>{stay ? 'After each visit you get a photo and a note.' : 'When the walk starts, you can follow along and get photos.'}</li>
          <li>If we cannot make it, we tell you early and credit you in full.</li>
        </ol>
      </section>

      {!hasHomeAccess ? (
        <Banner
          tone="warning"
          title="How will your walker get in?"
          action={
            <Link href="/app/household" className={buttonClasses('secondary')}>
              Add home access
            </Link>
          }
        >
          Add a key, lockbox or door code so your walker can reach your dog.
        </Banner>
      ) : null}

      <div className="flex flex-wrap gap-sm">
        <Link href="/app" className={buttonClasses('primary')}>
          Done
        </Link>
        <Link href="/app/billing" className={buttonClasses('ghost')}>
          Billing
        </Link>
      </div>
    </>
  )
}
