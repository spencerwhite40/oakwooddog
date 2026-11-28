import Link from 'next/link'
import { addLocalDays, localDate } from '@opc/core'
import { Banner, Card, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withUser } from '@/lib/db'
import { loadReadiness } from '@/lib/readiness'
import { cardLabel, publishableKey } from '@/lib/stripe'
import { listCards, ownerHousehold } from '@/server/payments'
import { BOOK_DAYS_AHEAD } from '@/server/booking'
import { loadPlans } from '@/server/plans'
import { serviceName } from '@/components/booking/quoteLines'
import { BookFlow, type BookCard, type BookService } from '@/components/booking/BookFlow'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Book a walk' }

const SERVICES = ['walk30', 'walk60', 'checkin15'] as const

/** O-02 Book a walk. The server works out readiness from the data, then hands plain values to the flow. */
export default async function BookPage({ searchParams }: { searchParams: Promise<{ recurring?: string; service?: string; dogs?: string }> }) {
  const s = await requireRole('owner')
  const sp = await searchParams
  const cfg = await getConfig()
  const r = await withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return null
    const readiness = await loadReadiness(c, h.id)
    const credit = Number((await c.query(`select public.credit_balance($1) b`, [h.id])).rows[0].b)
    return { readiness, credit }
  })

  if (!r?.readiness || !r.readiness.canBook) {
    const blockers = r?.readiness?.blockers ?? ['Finish your profile before you book.']
    const intakeDone = r?.readiness?.intakeComplete ?? false
    return (
      <>
        <h1 className="font-serif text-title">Book a walk</h1>
        <Banner tone="info" title="A few things first">
          <ul className="flex list-disc flex-col gap-xs pl-lg">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Banner>
        <Card className="flex flex-col gap-sm">
          <p className="text-body">{intakeDone ? 'Add what each dog needs, then come back to book.' : 'Your profile helps walkers keep your dog safe. It takes about 10 minutes.'}</p>
          <Link href={intakeDone ? '/app/dogs' : '/welcome'} className={buttonClasses('primary')}>
            {intakeDone ? 'Go to your dogs' : 'Finish your profile'}
          </Link>
        </Card>
      </>
    )
  }

  const plans = await loadPlans(s)
  const cards: BookCard[] = (await listCards(s.userId)).map((c) => ({ id: c.id, label: cardLabel(c), isDefault: c.isDefault }))
  const services: BookService[] = SERVICES.map((code) => ({ code, name: serviceName(code), oneOffCents: cfg.prices[code].oneOff, planCents: cfg.prices[code].recurring }))
  const today = localDate(new Date(), cfg.timezone)

  return (
    <>
      <h1 className="font-serif text-title">Book a walk</h1>
      <BookFlow
        dogs={r.readiness.dogs.map((d) => ({ id: d.id, name: d.name, ready: d.ready, missing: d.missing }))}
        services={services}
        today={today}
        maxDate={addLocalDays(today, BOOK_DAYS_AHEAD)}
        planMaxDate={addLocalDays(today, 28)}
        cards={cards}
        creditCents={r.credit}
        sameDayCents={cfg.surcharges.sameDayCents}
        publishableKey={publishableKey()}
        startRecurring={sp.recurring === '1'}
        hasLivePlan={plans.some((p) => p.status !== 'ended')}
        initialService={SERVICES.find((c) => c === sp.service)}
        initialDogIds={(sp.dogs ?? '').split(',').filter((d) => /^[0-9a-f-]{36}$/.test(d)).slice(0, 4)}
      />
    </>
  )
}
