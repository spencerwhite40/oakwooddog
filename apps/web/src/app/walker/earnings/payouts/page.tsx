import { ChevronLeft, Landmark } from 'lucide-react'
import { Badge, Card, EmptyState, Icon, Money, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { when } from '@/lib/walkerFormat'
import { PAYOUT_WORDS, listMyPayouts, type PayoutStatus } from '@/lib/walkerStatements'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Payouts' }

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y!, m! - 1, d!, 12)))
}
const payoutTone =(s: PayoutStatus) => (s === 'paid' ? 'success' : s === 'failed' || s === 'held' ? 'warning' : 'neutral')

/** WP-6.3: every weekly payout, newest first. Each opens its statement. */
export default async function PayoutsPage() {
  const s = await requireRole('walker')
  const payouts = await listMyPayouts(s.userId)
  return (
    <>
      <a href="/walker/earnings" className={`${buttonClasses('ghost')} self-start`}>
        <Icon icon={ChevronLeft} />
        Earnings
      </a>
      <PageHead title="Payouts" lead="One payout a week for the Monday to Sunday before. Open one for its statement." />
      {payouts.length ? (
        <Card as="section" padding="none" aria-label="Your payouts">
          <ul className="flex flex-col">
            {payouts.map((p) => (
              <li key={p.id} className="border-b border-default last:border-b-0">
                <a href={`/walker/earnings/payouts/${p.id}`} className="flex min-h-tap-lg items-center justify-between gap-sm px-md py-sm hover:bg-accent-tint">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body font-bold">
                      {dayLabel(p.periodStart)} to {dayLabel(p.periodEnd)}
                    </span>
                    <span className="text-small text-secondary">{p.paidAt ? `Sent ${when(p.paidAt)}` : PAYOUT_WORDS[p.status]}</span>
                  </span>
                  <span className="flex flex-col items-end gap-xs">
                    <Money cents={p.netCents} />
                    <Badge tone={payoutTone(p.status)}>{PAYOUT_WORDS[p.status]}</Badge>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <EmptyState icon={Landmark} title="No payouts yet" body="Your first payout is made the Monday after your first finished walk." />
      )}
    </>
  )
}
