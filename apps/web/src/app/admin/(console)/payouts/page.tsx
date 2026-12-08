import type { Metadata } from 'next'
import { Download } from 'lucide-react'
import { formatCents, formatRate } from '@opc/core'
import { Badge, Banner, Button, Card, Icon, TextField, buttonClasses, cx } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { approveBatchAction, markPaidAction, retryPayoutAction } from '@/server/adminPayouts'
import { loadPayoutsScreen, pickPeriod, todayLocal } from '@/server/adminPayoutsData'

export const metadata: Metadata = { title: 'Payouts and pay', robots: { index: false } }

const MSG: Record<string, { tone: 'success' | 'error' | 'info' | 'warning'; text: string }> = {
  approved: {
    tone: 'success',
    text: 'Batch approved. Every walker with a ready payout account has been paid.',
  },
  nothing: { tone: 'info', text: 'Nothing in this batch is waiting for approval.' },
  retried: { tone: 'success', text: 'Retried. The payout went through.' },
  failed: {
    tone: 'error',
    text: 'Retried, and Stripe refused it again. The reason is in the table.',
  },
  held: {
    tone: 'warning',
    text: 'This walker has not finished payout setup, so the payout is held until they do.',
  },
  marked: { tone: 'success', text: 'Marked paid. The reason is in the audit log.' },
  reason: { tone: 'error', text: 'Say how the payout was paid, in a few words.' },
  busy: { tone: 'error', text: 'That was a lot of presses. Wait a minute and try again.' },
  bad: { tone: 'error', text: 'That request was not valid.' },
  error: { tone: 'error', text: 'That did not work. Reload and try again.' },
  skipped: { tone: 'info', text: 'Nothing to send for that payout.' },
}

const STATUS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  pending: { label: 'Waiting', tone: 'neutral' },
  held: { label: 'Held, no payout account', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  paid: { label: 'Paid', tone: 'success' },
  carried: { label: 'Carried, nothing to send', tone: 'neutral' },
}
const KIND: Record<string, string> = {
  shift: 'Walk',
  cancellation_pay: 'Late cancel pay',
  deduction: 'Deduction',
}
const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.UTC(y!, m! - 1, d!, 12)))
}

/** D-09 payouts and pay (WP-6.2, 6.3, 6.6 summary, 6.8): approve the week's batch, then everything else. */
export default async function PayoutsAdmin({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; msg?: string }>
}) {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const q = await searchParams
  const now = new Date()
  const period = pickPeriod(q.period, now, cfg.timezone)
  const d = await loadPayoutsScreen(s.userId, period, cfg)
  const waiting = d.payouts.filter(
    (p) => !p.approvedAt && ['pending', 'held', 'failed'].includes(p.status),
  )
  const year = Number(todayLocal(now, cfg.timezone).slice(0, 4))
  const m = d.margin
  const msg = q.msg ? MSG[q.msg] : undefined
  return (
    <>
      <h1 className="font-serif text-title">Payouts and pay</h1>
      {cfg.solo.enabled ? (
        <>
          <Banner tone="info" title="You make every visit yourself">
            Customer payments go straight to your Stripe balance, so there is no walker pay to send.
            Your earnings and the file for your accountant are under Reports. The batch and pay
            lines below only matter once other walkers join.
          </Banner>
          <div className="flex flex-wrap gap-sm">
            <a href="/admin/reports" className={buttonClasses('primary')}>
              See earnings
            </a>
            <a href="/admin/reports/margin" className={buttonClasses('secondary')} download>
              <Icon icon={Download} />
              Last 28 days for your accountant
            </a>
          </div>
        </>
      ) : null}
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}

      <Card as="section" aria-labelledby="batch" className="flex flex-col gap-sm">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <h2 id="batch" className="text-heading">
            Week of {dayLabel(d.periodStart)} to {dayLabel(d.periodEnd)}
          </h2>
          <form action={approveBatchAction}>
            <input type="hidden" name="period" value={d.periodStart} />
            <Button type="submit" disabled={waiting.length === 0}>
              Approve payout batch
            </Button>
          </form>
        </div>
        <p className="text-body text-secondary">
          {d.payouts.length === 0
            ? 'No payouts for this week yet. The batch is built each Monday at 9 AM for the week before.'
            : `${d.payouts.length} ${d.payouts.length === 1 ? 'payout' : 'payouts'}, ${formatCents(d.payouts.reduce((t, p) => t + p.netCents, 0))} in all. ${waiting.length} waiting for approval.`}
        </p>
        {d.batches.length ? (
          <nav aria-labelledby="other-weeks" className="flex flex-wrap items-center gap-sm">
            <span id="other-weeks" className="text-small text-secondary">
              Weeks with payouts:
            </span>
            {d.batches.map((b) => (
              <a
                key={b.periodStart}
                href={`/admin/payouts?period=${b.periodStart}`}
                aria-current={b.periodStart === d.periodStart ? 'page' : undefined}
                className={buttonClasses(
                  b.periodStart === d.periodStart ? 'secondary' : 'ghost',
                  'md',
                )}
              >
                Week of {dayLabel(b.periodStart)}
                {b.failed ? <Badge tone="danger">{b.failed} failed</Badge> : null}
              </a>
            ))}
          </nav>
        ) : null}
      </Card>

      <DataTable
        caption="Walker pay for the week"
        headers={['Walker', 'Earned', 'Deductions', 'Carried', 'Net', 'Status', 'Paid', 'Actions']}
        align={['left', 'right', 'right', 'right', 'right', 'left', 'left', 'left']}
        empty="No payouts for this week."
        rows={d.payouts.map((p) => ({
          key: p.id,
          cells: [
            <span key="n" className="flex flex-col">
              <span>{p.walkerName}</span>
              {p.walkerStatus === 'deactivated' ? (
                <span className="text-caption text-secondary">Deactivated, still paid</span>
              ) : null}
            </span>,
            formatCents(p.grossCents),
            p.deductionCents ? `-${formatCents(p.deductionCents)}` : formatCents(0),
            formatCents(p.carryInCents - p.carryOutCents),
            <strong key="net">{formatCents(p.netCents)}</strong>,
            <span key="st" className="flex flex-col gap-xs">
              <Badge tone={STATUS[p.status]?.tone ?? 'neutral'}>
                {STATUS[p.status]?.label ?? p.status}
              </Badge>
              {p.failureReason && p.status === 'failed' ? (
                <span className="text-caption text-secondary">
                  {p.attempts} tries. {p.failureReason}
                  {p.nextRetryAt
                    ? ` Next try ${nyDateTime(p.nextRetryAt)}.`
                    : ' No more automatic tries.'}
                </span>
              ) : null}
              {p.manualReason ? (
                <span className="text-caption text-secondary">Marked paid: {p.manualReason}</span>
              ) : null}
            </span>,
            nyDateTime(p.paidAt),
            ['failed', 'held', 'pending'].includes(p.status) ? (
              <span key="a" className="flex flex-col gap-xs">
                {p.status === 'failed' || p.status === 'held' ? (
                  <form action={retryPayoutAction}>
                    <input type="hidden" name="period" value={d.periodStart} />
                    <input type="hidden" name="payoutId" value={p.id} />
                    <Button type="submit" variant="secondary" size="md">
                      Retry now
                    </Button>
                  </form>
                ) : null}
                <details>
                  <summary className="min-h-tap cursor-pointer text-small underline underline-offset-4">
                    Mark paid another way
                  </summary>
                  <form action={markPaidAction} className="flex flex-col gap-xs pt-xs">
                    <input type="hidden" name="period" value={d.periodStart} />
                    <input type="hidden" name="payoutId" value={p.id} />
                    <TextField
                      label="How it was paid"
                      name="reason"
                      required
                      minLength={3}
                      maxLength={500}
                      help="For example, check number 1042"
                    />
                    <Button type="submit" variant="secondary" size="md">
                      Mark paid
                    </Button>
                  </form>
                </details>
              </span>
            ) : (
              ''
            ),
          ],
        }))}
      />

      <Card as="section" aria-labelledby="margin" className="flex flex-col gap-sm">
        <h2 id="margin" className="text-heading">
          Margin for the week
        </h2>
        <dl className="grid grid-cols-2 gap-sm md:grid-cols-4">
          <Fig label="Revenue" value={formatCents(m.total.revenueCents)} />
          <Fig label="Walker pay" value={formatCents(m.total.payCents)} />
          <Fig label="Take" value={formatCents(m.total.takeCents)} />
          <Fig
            label="Take per walker-hour"
            value={
              m.total.takePerHourCents == null ? 'No walks' : formatRate(m.total.takePerHourCents)
            }
            note={`Target ${formatRate(m.targetCentsPerHr)}, floor ${formatRate(m.floorCentsPerHr)}`}
          />
        </dl>
        <p className={cx('text-small', m.belowFloor ? 'text-danger' : 'text-secondary')}>
          {m.shifts.length} {m.shifts.length === 1 ? 'walk' : 'walks'}. {m.belowTarget} under the
          target, {m.belowFloor} under the floor.{' '}
          <a href="/admin/reports" className="underline underline-offset-4">
            Full margin report
          </a>
        </p>
      </Card>

      <DataTable
        caption="Pay lines for the week"
        headers={['Walker', 'Day', 'Line', 'Service', 'Amount']}
        align={['left', 'left', 'left', 'left', 'right']}
        empty="No pay lines for this week."
        rows={d.lines.map((l) => ({
          key: l.id,
          cells: [
            l.walkerName,
            dayLabel(l.day),
            KIND[l.kind] ?? l.kind,
            l.service ?? '',
            l.kind === 'deduction' ? (
              <span key="x" className="text-danger">
                -{formatCents(l.deductionCents)}
              </span>
            ) : (
              formatCents(l.payCents)
            ),
          ],
        }))}
      />

      <Card as="section" aria-labelledby="exports" className="flex flex-col gap-sm">
        <h2 id="exports" className="text-heading">
          Exports
        </h2>
        <div className="flex flex-wrap gap-sm">
          <a
            href={`/admin/payouts/export?period=${d.periodStart}`}
            className={buttonClasses('secondary')}
            download
          >
            <Icon icon={Download} />
            This week for accounting
          </a>
          {[year, year - 1].map((y) => (
            <a
              key={y}
              href={`/admin/payouts/year-end?year=${y}`}
              className={buttonClasses('secondary')}
              download
            >
              <Icon icon={Download} />
              {y} payouts by walker
            </a>
          ))}
        </div>
        <p className="text-small text-secondary">
          The year file totals what each walker was paid and whether their tax details are on file.
          Stripe produces and files the 1099 forms; we never hold tax ID numbers.
        </p>
      </Card>
    </>
  )
}

function Fig({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-xs">
      <dt className="text-small text-secondary">{label}</dt>
      <dd className="font-serif text-price lining-nums tabular-nums">{value}</dd>
      {note ? <dd className="text-caption text-secondary">{note}</dd> : null}
    </div>
  )
}
