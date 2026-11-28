import { formatCents } from '@opc/core'
import { Badge, Card, PriceLine, Receipt, cx, focusRing, type BadgeTone } from '@opc/ui'
import type { BillingOrder } from '@/server/billing'

const STATUS: Record<BillingOrder['status'], { label: string; tone: BadgeTone }> = {
  paid: { label: 'Paid', tone: 'success' },
  pending: { label: 'Processing', tone: 'neutral' },
  failed: { label: 'Not paid', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'accent' },
  partially_refunded: { label: 'Part refunded', tone: 'accent' },
}

const date = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso))

/** O-12 receipts: every charge with its lines (G-03), what credit covered, and any refund. */
export function ReceiptList({ orders, stripeReceipts }: { orders: BillingOrder[]; stripeReceipts: boolean }) {
  if (orders.length === 0) return <p className="text-body text-secondary">No payments yet.</p>
  return (
    <ul className="flex flex-col gap-md">
      {orders.map((o) => {
        const s = STATUS[o.status]
        return (
          <li key={o.id}>
            <Card className="flex flex-col gap-sm">
              <div className="flex flex-wrap items-center gap-sm">
                <h3 className="min-w-0 flex-1 text-body font-bold">{o.description}</h3>
                <Badge tone={s.tone}>{s.label}</Badge>
              </div>
              <p className="text-small text-secondary">{date(o.createdAt)}</p>
              <details>
                <summary className={cx('min-h-tap cursor-pointer py-sm text-body', focusRing)}>
                  {formatCents(o.amountCents)}
                  {o.status === 'failed' && o.failureMessage ? `. ${o.failureMessage}` : ''}
                </summary>
                <Receipt label={`Receipt for ${o.description}`}>
                  {o.lines.map((l, i) => (
                    <PriceLine key={i} label={l.description} cents={Math.abs(l.amountCents)} variant={l.amountCents < 0 ? 'discount' : 'default'} />
                  ))}
                  <PriceLine label="Total" cents={o.amountCents} variant="total" />
                  {o.creditCents > 0 ? <PriceLine label="Credit applied" cents={o.creditCents} variant="credit" /> : null}
                  {o.status !== 'failed' && o.creditCents > 0 ? <PriceLine label="Charged to your card" cents={o.cardCents} /> : null}
                  {o.refunds.map((r, i) => (
                    <PriceLine
                      key={`r${i}`}
                      label={r.toCard ? 'Refunded to your card' : 'Refunded'}
                      note={`${date(r.createdAt)}. Banks take 5 to 10 days to show it.`}
                      cents={r.amountCents}
                      variant="credit"
                    />
                  ))}
                </Receipt>
              </details>
              {stripeReceipts && o.receiptUrl ? (
                <a href={o.receiptUrl} target="_blank" rel="noopener noreferrer" className={cx('min-h-tap self-start py-sm text-body underline', focusRing)}>
                  Card receipt from Stripe
                </a>
              ) : null}
            </Card>
          </li>
        )
      })}
    </ul>
  )
}
