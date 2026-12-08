import Link from 'next/link'
import { formatCents } from '@opc/core'
import { Banner, Card, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { shortDate } from '@/lib/format'
import { payments, publishableKey } from '@/lib/stripe'
import { loadBilling } from '@/server/billing'
import { CARDS_NOT_OPEN, cardPaymentsOpen } from '@/server/payments'
import { PaymentMethods } from '@/components/billing/PaymentMethods'
import { PaymentFailedPanel } from '@/components/billing/PaymentFailedPanel'
import { ReceiptList } from '@/components/billing/ReceiptList'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Billing' }

/** O-12 Billing: cards (P-05), upcoming charges, receipts and refunds, and the failed-payment panel (P-29). */
export default async function BillingPage() {
  const s = await requireRole('owner')
  const b = await loadBilling(s)
  const live = b.plans.filter((p) => p.status !== 'ended')
  return (
    <>
      <h1 className="font-serif text-title">Billing</h1>

      <PaymentFailedPanel
        failed={b.failed.map((f) => ({ id: f.id, description: f.description, amountCents: f.amountCents, failureMessage: f.failureMessage, nextRetryAt: f.nextRetryAt }))}
        paused={b.pausedForPayment}
        publishableKey={publishableKey()}
      />

      <section aria-labelledby="cards" className="flex flex-col gap-sm">
        <h2 id="cards" className="text-heading">
          Payment method
        </h2>
        {cardPaymentsOpen() ? <PaymentMethods cards={b.cards} publishableKey={publishableKey()} /> : <Banner tone="info">{CARDS_NOT_OPEN}</Banner>}
      </section>

      <section aria-labelledby="upcoming" className="flex flex-col gap-sm">
        <h2 id="upcoming" className="text-heading">
          Upcoming charges
        </h2>
        {live.length === 0 ? (
          <p className="text-body text-secondary">Nothing is scheduled. One-off walks are charged when you book.</p>
        ) : (
          <ul className="flex flex-col gap-sm">
            {live.map((p) => (
              <li key={p.id}>
                <Card className="flex flex-col gap-xs">
                  <span className="text-body font-bold">Walk plan</span>
                  {p.nextChargeOn ? (
                    <span className="text-body">
                      About {formatCents(p.weeklyCents)} on {shortDate(p.nextChargeOn)} for the week after.
                    </span>
                  ) : (
                    <span className="text-body">{p.status === 'paused' && p.pausedReason === 'payment' ? 'Paused until the payment is fixed.' : 'No more charges.'}</span>
                  )}
                  <Link href="/app/plans" className={buttonClasses('ghost')}>
                    Manage plan
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="credit" className="flex flex-col gap-sm">
        <h2 id="credit" className="text-heading">
          Credit
        </h2>
        <Card className="flex flex-wrap items-center gap-md">
          <span className="flex-1 text-body">
            {b.creditBalanceCents > 0 ? `You have ${formatCents(b.creditBalanceCents)} in credit. It comes off your next charge.` : 'You have no credit right now.'}
          </span>
          <Link href="/app/credit" className={buttonClasses('secondary')}>
            See credit
          </Link>
        </Card>
      </section>

      <section aria-labelledby="receipts" className="flex flex-col gap-sm">
        <h2 id="receipts" className="text-heading">
          Receipts
        </h2>
        <ReceiptList orders={b.orders} stripeReceipts={cardPaymentsOpen() && payments().mode === 'stripe'} />
      </section>
    </>
  )
}
