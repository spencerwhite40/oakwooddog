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
import { loadHomeAccess } from '@/server/homeAccess'
import { DROPIN_TIMES, MAX_STAY_NIGHTS, OVERNIGHT_TIMES } from '@/server/sitting'
import { loadPlans } from '@/server/plans'
import { serviceName } from '@/components/booking/quoteLines'
import { myWaitlist } from '@/server/waitlist'
import { BookFlow, type BookCard, type BookService } from '@/components/booking/BookFlow'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Book' }

const SERVICES = ['walk30', 'walk60', 'checkin15', 'dropin30', 'overnight'] as const
const BLURBS: Record<(typeof SERVICES)[number], string> = {
  walk30: 'A good neighborhood walk, fresh water, and a photo when we drop off.',
  walk60: 'A long walk for dogs with energy to burn.',
  checkin15: 'A quick potty break, fresh water, and some attention.',
  dropin30: 'A 30-minute visit at home: meals, potty, play, and any medicine. Up to 3 a day.',
  overnight: 'Your sitter arrives in the evening, stays the night, and leaves after breakfast.',
}

/** O-02 Book a walk. The server works out readiness from the data, then hands plain values to the flow. */
export default async function BookPage({ searchParams }: { searchParams: Promise<{ recurring?: string; service?: string; dogs?: string; welcome?: string; category?: string; date?: string; time?: string }> }) {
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
        <h1 className="font-serif text-title">Book</h1>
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
  const services: BookService[] = SERVICES.map((code) => ({
    code,
    category: code === 'dropin30' || code === 'overnight' ? 'sitting' : 'walk',
    name: serviceName(code),
    blurb: BLURBS[code],
    minutes: cfg.prices[code].minutes,
    oneOffCents: cfg.prices[code].oneOff,
    planCents: cfg.prices[code].recurring,
    extraDogOneOffCents: cfg.prices[code].extraDogOneOff,
    extraDogPlanCents: cfg.prices[code].extraDogRecurring,
  }))
  const access = await loadHomeAccess(s.userId)
  const waitlist = await myWaitlist(s.userId)
  const today = localDate(new Date(), cfg.timezone)

  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">{sp.welcome === '1' ? 'Book your first visit' : 'Book'}</h1>
        <p className="text-body text-secondary">Walks and in-home care, arranged around your dog. You see the full price before you confirm.</p>
      </div>
      <BookFlow
        dogs={r.readiness.dogs.map((d) => ({ id: d.id, name: d.name, ready: d.ready, missing: d.missing }))}
        services={services}
        today={today}
        maxDate={addLocalDays(today, BOOK_DAYS_AHEAD)}
        planMaxDate={addLocalDays(today, 28)}
        cards={cards}
        creditCents={r.credit}
        sameDayCents={cfg.surcharges.sameDayCents}
        freeCancelHours={cfg.cancellation.freeHours}
        publishableKey={publishableKey()}
        startRecurring={sp.recurring === '1'}
        hasLivePlan={plans.some((p) => p.status !== 'ended')}
        initialService={SERVICES.find((c) => c === sp.service)}
        access={access?.setAt ? access : access ? { ...access, setAt: null } : null}
        revealHours={cfg.access.revealWindowHoursAfterWalk}
        dropinTimes={DROPIN_TIMES}
        overnightTimes={OVERNIGHT_TIMES}
        maxStayDays={MAX_STAY_NIGHTS}
        welcome={sp.welcome === '1'}
        initialCategory={sp.category === 'sitting' ? 'sitting' : undefined}
        initialDogIds={(sp.dogs ?? '').split(',').filter((d) => /^[0-9a-f-]{36}$/.test(d)).slice(0, 4)}
        initialDate={/^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? sp.date : undefined}
        initialTime={/^\d{2}:\d{2}$/.test(sp.time ?? '') ? sp.time : undefined}
        waitlist={waitlist}
      />
    </>
  )
}
