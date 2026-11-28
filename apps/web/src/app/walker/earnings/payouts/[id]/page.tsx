import { notFound } from 'next/navigation'
import { ChevronLeft, Download } from 'lucide-react'
import { Badge, Card, Icon, Money, buttonClasses } from '@opc/ui'
import { formatCents } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { when } from '@/lib/walkerFormat'
import { PAYOUT_WORDS, loadStatement } from '@/lib/walkerStatements'
import { PageHead, StatTile } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Payout statement' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y!, m! - 1, d!, 12)))
}

/** WP-6.3 statement: every line of one weekly payout, adding up to what was sent. */
export default async function StatementPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireRole('walker')
  const { id } = await params
  if (!UUID.test(id)) notFound()
  const st = await loadStatement(s.userId, id)
  if (!st) notFound()
  return (
    <>
      <a href="/walker/earnings/payouts" className={`${buttonClasses('ghost')} self-start`}>
        <Icon icon={ChevronLeft} />
        Payouts
      </a>
      <PageHead title="Payout statement" lead={`${dayLabel(st.periodStart)} to ${dayLabel(st.periodEnd)}`}>
        <Badge tone={st.status === 'paid' ? 'success' : st.status === 'failed' || st.status === 'held' ? 'warning' : 'neutral'} className="self-start">
          {PAYOUT_WORDS[st.status]}
        </Badge>
      </PageHead>
      <section aria-label="Statement totals" className="grid grid-cols-2 gap-sm md:grid-cols-4">
        <StatTile label="Earned" value={formatCents(st.grossCents)} />
        <StatTile label="Deductions" value={formatCents(st.deductionCents)} />
        <StatTile label="Carried" value={formatCents(st.carryInCents - st.carryOutCents)} note="Shortfall from or to other weeks" />
        <StatTile label="Sent to your bank" value={formatCents(st.netCents)} note={st.paidAt ? `On ${when(st.paidAt)}` : undefined} />
      </section>
      <Card as="section" padding="none" aria-label="Statement lines">
        <ul className="flex flex-col">
          {st.lines.map((l, i) => (
            <li key={`${l.kind}-${l.shiftId ?? i}-${i}`} className="flex min-h-tap-lg items-center justify-between gap-sm border-b border-default px-md py-sm last:border-b-0">
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-bold">
                  {l.label}
                  {l.service ? `, ${l.service}` : ''}
                </span>
                <span className="text-small text-secondary">{dayLabel(l.day)}</span>
              </span>
              {l.amountCents < 0 ? <span className="text-body tabular-nums text-danger">{formatCents(l.amountCents)}</span> : <Money cents={l.amountCents} />}
            </li>
          ))}
          <li className="flex min-h-tap-lg items-center justify-between gap-sm px-md py-sm">
            <span className="text-body font-bold">Total</span>
            <Money cents={st.netCents} />
          </li>
        </ul>
      </Card>
      {st.transferRef ? <p className="text-small text-secondary">Stripe reference ending {st.transferRef}.</p> : null}
      <a href={`/walker/earnings/payouts/${st.id}/statement`} className={`${buttonClasses('secondary')} self-start`} download>
        <Icon icon={Download} />
        Download this statement
      </a>
    </>
  )
}
