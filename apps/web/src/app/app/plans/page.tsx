import Link from 'next/link'
import { Repeat } from 'lucide-react'
import { formatCents } from '@opc/core'
import { Badge, Card, EmptyState, buttonClasses, cx, focusRing, type BadgeTone } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { WALK_STATE_WORDS, dogList, shortDate, walkWhen } from '@/lib/format'
import { cardLabel } from '@/lib/stripe'
import { chargeableCard, customerIdFor } from '@/server/payments'
import { loadPlans, type PlanSummary } from '@/server/plans'
import { PlanPanel } from '@/components/billing/PlanPanel'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Walk plans' }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

function status(p: PlanSummary): { label: string; tone: BadgeTone; line: string } {
  if (p.status === 'ended') return { label: 'Ended', tone: 'neutral', line: p.endsOn ? `Ended ${shortDate(p.endsOn)}.` : 'This plan has ended.' }
  if (p.status === 'cancelling') return { label: 'Ending', tone: 'warning', line: `Ends ${p.endsOn ? shortDate(p.endsOn) : 'soon'}. Visits until then go ahead.` }
  if (p.status === 'paused' && p.pausedReason === 'payment') return { label: 'Paused', tone: 'danger', line: 'Paused after failed payments. Fix the payment on the billing page.' }
  if (p.status === 'paused') return { label: 'Paused', tone: 'warning', line: p.pausedUntilOn ? `Paused. Walks start again ${shortDate(p.pausedUntilOn)}.` : 'Paused.' }
  return { label: 'Active', tone: 'success', line: p.inMinimumTerm ? `In the 4-week minimum until ${shortDate(p.minEndOn)}.` : 'Past the 4-week minimum.' }
}

/** O-07 Recurring plans: weekdays, times, dogs, weekly price, next charge and card, and P-07. */
export default async function PlansPage() {
  const s = await requireRole('owner')
  const plans = await loadPlans(s)
  const customer = await customerIdFor(s.userId)
  const card = customer ? await chargeableCard(customer) : null
  const hasLive = plans.some((p) => p.status !== 'ended')
  return (
    <>
      <div className="flex flex-wrap items-center gap-md">
        <h1 className="flex-1 font-serif text-title">Walk plans</h1>
        {!hasLive ? (
          <Link href="/app/book?recurring=1" className={buttonClasses('primary')}>
            New plan
          </Link>
        ) : null}
      </div>

      {plans.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title="No walk plan yet"
          body="A plan books the same walks every week at plan prices. It needs 2 or more visits a week and runs at least 4 weeks."
          action={
            <Link href="/app/book?recurring=1" className={buttonClasses('primary')}>
              New plan
            </Link>
          }
        />
      ) : null}

      {plans.map((p) => {
        const st = status(p)
        return (
          <Card key={p.id} as="section" aria-label="Walk plan" className="flex flex-col gap-md">
            <div className="flex flex-wrap items-center gap-sm">
              <h2 className="flex-1 text-heading">Started {shortDate(p.startedOn)}</h2>
              <Badge tone={st.tone}>{st.label}</Badge>
            </div>
            <p className="text-body">{st.line}</p>
            <ul className="flex flex-col gap-xs">
              {p.visits.map((v) => (
                <li key={v.id} className="text-body">
                  {DAYS[v.weekday]} at {clock(v.startLocalTime)}: {v.service} with {dogList(v.dogNames)}
                </li>
              ))}
            </ul>
            {p.status !== 'ended' ? (
              <dl className="grid grid-cols-1 gap-sm md:grid-cols-3">
                <div>
                  <dt className="text-small text-secondary">Each week</dt>
                  <dd className="text-body">{formatCents(p.weeklyCents)}</dd>
                </div>
                <div>
                  <dt className="text-small text-secondary">Next charge</dt>
                  <dd className="text-body">{p.nextChargeOn ? `${shortDate(p.nextChargeOn)}, 6:00 PM` : 'None'}</dd>
                </div>
                <div>
                  <dt className="text-small text-secondary">Card</dt>
                  <dd className="text-body">{card ? cardLabel(card) : 'No card on file'}</dd>
                </div>
              </dl>
            ) : null}
            {p.upcoming.length ? (
              <div className="flex flex-col gap-xs">
                <h3 className="text-body font-bold">Coming up</h3>
                <ul className="flex flex-col gap-xs">
                  {p.upcoming.map((u) => (
                    <li key={u.id} className="text-body">
                      <Link href={`/app/walks/${u.id}`} className={cx('inline-flex min-h-tap items-center underline', focusRing)}>
                        {walkWhen(u.start)}
                      </Link>{' '}
                      <span className="text-secondary">{WALK_STATE_WORDS[u.state] ?? u.state}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <PlanPanel planId={p.id} canPause={p.status === 'active'} canCancel={p.status === 'active' || p.status === 'paused'} />
          </Card>
        )
      })}
    </>
  )
}
