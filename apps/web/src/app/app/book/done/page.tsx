import Link from 'next/link'
import { notFound } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Banner, Card, PriceLine, Receipt, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { dogList, shortDate, walkWhen } from '@/lib/format'
import { loadConfirmation } from '@/server/booking'
import { loadPlans } from '@/server/plans'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Booked' }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** A one-event calendar file for the walk, as a data link, so nothing is stored or sent anywhere. */
function calendarLink(a: { id: string; start: Date; minutes: number; title: string }) {
  const end = new Date(a.start.getTime() + a.minutes * 60_000)
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Oakwood Pet Care//Booking//EN',
    'BEGIN:VEVENT',
    `UID:${a.id}@oakwoodpetcare`,
    `DTSTAMP:${icsTime(new Date())}`,
    `DTSTART:${icsTime(a.start)}`,
    `DTEND:${icsTime(end)}`,
    `SUMMARY:${a.title.replace(/[,;\\]/g, ' ')}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`
}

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
        </Card>
      ) : null}

      {conf?.start && !many ? (
        <Card className="flex flex-col gap-sm">
          <p className="text-heading">
            {dogList(dogs)}, {walkWhen(conf.start)}
          </p>
          <p className="text-body text-secondary">{conf.serviceName}</p>
          <div className="flex flex-wrap gap-sm">
            <a href={calendarLink({ id: conf.shiftId ?? conf.orderId, start: new Date(conf.start), minutes, title: `${conf.serviceName} for ${dogList(dogs)}` })} download="oakwood-walk.ics" className={buttonClasses('secondary')}>
              Add to calendar
            </a>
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
            {plan.nextChargeOn ? ` We charge the next week on ${shortDate(plan.nextChargeOn)} at 6:00 PM.` : ''}
          </p>
          <Link href="/app/plans" className={buttonClasses('ghost')}>
            See your plan
          </Link>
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
          <li>We confirm your {stay ? 'sitter' : 'walker'} and tell you who it is.</li>
          <li>The day before, we send a reminder.</li>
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
