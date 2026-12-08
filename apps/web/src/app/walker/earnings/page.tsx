import { redirect } from 'next/navigation'
import { ChevronLeft, ChevronRight, Download, Landmark, Wallet } from 'lucide-react'
import { Badge, Banner, Card, EmptyState, Icon, Money, buttonClasses, cx } from '@opc/ui'
import { formatCents } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadEarnings, weekOf } from '@/lib/walkerEarnings'
import { loadPayoutAccount } from '@/lib/walkerPayout'
import { WEEKDAYS, when } from '@/lib/walkerFormat'
import { PageHead, StatTile } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Earnings' }

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y!, m! - 1, d!, 12))
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  }).format(date)
}
const weekday = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(y!, m! - 1, d!, 12)).getUTCDay()]!
}
const STATUS_WORDS: Record<string, string> = {
  pending: 'Pending',
  paid: 'Paid',
  failed: 'Payout delayed',
  held: 'Waiting on payout setup',
  carried: 'Carried',
}
const REASON_WORDS: Record<string, string> = { late_cancel: 'Late release', no_show: 'Missed walk' }

/** W-09 earnings by week, Monday to Sunday. A line reads pending until its weekly payout (WP-6.2) is sent. */
export default async function EarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>
}) {
  const s = await requireRole('walker')
  // The business owner is not paid out; what the business earned is under admin Reports.
  if (s.role === 'admin') redirect('/admin/reports')
  const cfg = await getConfig()
  const now = new Date()
  const { week } = await searchParams
  const e = await loadEarnings(s.userId, weekOf(week, now, cfg.timezone), cfg, now)
  const account = await loadPayoutAccount(s.userId)
  const year = e.weekStart.slice(0, 4)
  return (
    <>
      <PageHead title="Earnings" lead="What you earned each week, after any deductions." />
      {account && !account.payoutsEnabled ? (
        <Banner tone="warning" title="Set up payouts to get paid">
          <span className="flex flex-col gap-xs">
            <span>
              Your earnings are safe and wait for you. Connect a bank account through Stripe and
              they go out on the next payout day.
            </span>
            <a href="/walker/payout" className="font-bold underline">
              {account.connected ? 'Finish payout setup' : 'Set up payouts'}
            </a>
          </span>
        </Banner>
      ) : null}
      <nav aria-label="Weeks" className="flex items-center justify-between gap-sm">
        <a
          href={`/walker/earnings?week=${e.prevWeek}`}
          className={buttonClasses('ghost')}
          aria-label="Earlier week"
        >
          <Icon icon={ChevronLeft} />
          <span className="hidden sm:inline">Earlier week</span>
        </a>
        <p className="text-center text-body font-bold">
          {dayLabel(e.weekStart)} to {dayLabel(e.weekEnd)}
        </p>
        {e.nextWeek ? (
          <a
            href={`/walker/earnings?week=${e.nextWeek}`}
            className={buttonClasses('ghost')}
            aria-label="Later week"
          >
            <span className="hidden sm:inline">Later week</span>
            <Icon icon={ChevronRight} />
          </a>
        ) : (
          <span className="min-w-tap" />
        )}
      </nav>
      <section aria-label="Week totals" className="grid grid-cols-2 gap-sm md:grid-cols-4">
        <StatTile
          label="Earned"
          value={formatCents(e.grossCents)}
          note={`${e.walks} ${e.walks === 1 ? 'walk' : 'walks'}`}
        />
        <StatTile label="Deductions" value={formatCents(e.deductionCents)} />
        <StatTile
          label="Net for the week"
          value={formatCents(e.netCents)}
          note={e.pendingCents ? `${formatCents(e.pendingCents)} pending` : 'All paid'}
        />
        <StatTile label={`${year} so far`} value={formatCents(e.yearToDateCents)} />
      </section>
      <p className="text-small text-secondary">
        Payouts go out each {WEEKDAYS[cfg.payouts.weekday]} for the week before, once your payout
        account is set up.
      </p>

      {e.lines.length || e.deductions.length ? (
        <Card as="section" padding="none" aria-label="Lines for the week">
          <ul className="flex flex-col">
            {e.lines.map((l) => (
              <li key={l.id} className="border-b border-default last:border-b-0">
                <a
                  href={l.shiftId ? `/walker/earnings/${l.shiftId}` : undefined}
                  className="flex min-h-tap-lg items-center justify-between gap-sm px-md py-sm hover:bg-accent-tint"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body font-bold">
                      {l.kind === 'cancellation_pay'
                        ? `Late cancel pay${l.serviceName ? `, ${l.serviceName}` : ''}`
                        : (l.serviceName ?? 'Walk')}
                    </span>
                    <span className="text-small text-secondary">
                      {l.start
                        ? when(l.start, now)
                        : `${weekday(l.earnedOn)} ${dayLabel(l.earnedOn)}`}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-xs">
                    <Money cents={l.payCents} />
                    <Badge
                      tone={
                        l.status === 'paid'
                          ? 'success'
                          : l.status === 'failed'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {STATUS_WORDS[l.status] ?? l.status}
                    </Badge>
                  </span>
                </a>
              </li>
            ))}
            {e.deductions.map((d) => (
              <li key={d.id} className="border-b border-default last:border-b-0">
                <a
                  href={d.shiftId ? `/walker/earnings/${d.shiftId}` : undefined}
                  className={cx(
                    'flex min-h-tap-lg items-center justify-between gap-sm px-md py-sm hover:bg-accent-tint',
                  )}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body font-bold">
                      {REASON_WORDS[d.reason] ?? 'Deduction'}
                    </span>
                    <span className="text-small text-secondary">
                      {d.start ? when(d.start, now) : when(d.createdAt, now)}
                    </span>
                  </span>
                  <span className="text-body tabular-nums text-danger">
                    {formatCents(-d.amountCents)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <EmptyState
          icon={Wallet}
          title="Nothing earned this week"
          body="Finished walks show up here with their pay."
        />
      )}
      <div className="flex flex-col gap-sm sm:flex-row sm:flex-wrap">
        <a href="/walker/earnings/payouts" className={buttonClasses('secondary')}>
          <Icon icon={Landmark} />
          Payouts and statements
        </a>
        <a
          href={`/walker/earnings/export?year=${year}`}
          className={buttonClasses('secondary')}
          download
        >
          <Icon icon={Download} />
          Download {year} spreadsheet
        </a>
      </div>
    </>
  )
}
