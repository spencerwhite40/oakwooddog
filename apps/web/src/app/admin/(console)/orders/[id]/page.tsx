import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Badge, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { loadOrder, stripePaymentUrl } from '@/server/adminOrdersData'
import { ORDER_KIND_LABEL, ORDER_STATUS_LABEL } from '@/server/adminRecordsTypes'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { RefundDialog } from '@/components/admin/RefundDialog'

export const metadata: Metadata = { title: 'Order', robots: { index: false } }

/** D-07 order detail: lines, payment, walks, refunds, and the P-21 refund dialog. */
export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin()
  const { id } = await params
  const o = await loadOrder(s.userId, id)
  if (!o) notFound()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/admin/orders" className="text-small underline underline-offset-4">
          Back to orders
        </a>
        <h1 className="font-serif text-title">{o.description ?? ORDER_KIND_LABEL[o.kind] ?? 'Order'}</h1>
        <p className="flex flex-wrap items-center gap-sm text-body text-secondary">
          <Badge tone={o.status === 'paid' ? 'success' : o.status === 'failed' ? 'danger' : 'neutral'}>{ORDER_STATUS_LABEL[o.status] ?? o.status}</Badge>
          <a href={`/admin/customers/${o.householdId}`} className="underline underline-offset-4">
            {o.ownerName}
          </a>
          <span>{nyDateTime(o.createdAt)}</span>
          <span className="text-small" title={`Order id ${o.id}`}>
            Order #{o.id.slice(0, 8).toUpperCase()}
          </span>
        </p>
      </div>

      <div className="grid grid-cols-1 gap-md lg:grid-cols-2">
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">Payment</h2>
          <dl className="grid grid-cols-2 gap-xs text-body">
            <dt>Total</dt>
            <dd className="text-right">{formatCents(o.amountCents)}</dd>
            {o.discountCents ? (
              <>
                <dt>Discount</dt>
                <dd className="text-right">{formatCents(-o.discountCents)}</dd>
              </>
            ) : null}
            {o.surchargeCents ? (
              <>
                <dt>Surcharge</dt>
                <dd className="text-right">{formatCents(o.surchargeCents)}</dd>
              </>
            ) : null}
            <dt>Credit used</dt>
            <dd className="text-right">{formatCents(o.creditCents)}</dd>
            <dt>Charged to card</dt>
            <dd className="text-right">{formatCents(o.cardCents)}</dd>
            <dt>Refunded</dt>
            <dd className="text-right">{formatCents(o.refundedCents)}</dd>
          </dl>
          {o.failureMessage ? (
            <p className="text-small text-danger">
              Last failure: {o.failureMessage} ({o.failureCount} {o.failureCount === 1 ? 'try' : 'tries'})
            </p>
          ) : null}
          <p className="flex flex-wrap gap-sm text-small">
            {o.paymentIntentId ? (
              <a href={stripePaymentUrl(o.paymentIntentId)} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                Open in Stripe (test mode)
              </a>
            ) : (
              <span className="text-secondary">No card payment on file.</span>
            )}
            {o.receiptUrl ? (
              <a href={o.receiptUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                Receipt
              </a>
            ) : null}
          </p>
        </Card>
        <Card className="flex flex-col gap-sm">
          <h2 className="text-heading">Refund</h2>
          <p className="text-body">
            {formatCents(o.refundableCents)} left to refund{o.cardRefundableCents ? `, up to ${formatCents(o.cardRefundableCents)} of it to the card` : ''}.
          </p>
          <div>
            <RefundDialog orderId={o.id} refundableCents={o.refundableCents} cardRefundableCents={o.cardRefundableCents} />
          </div>
        </Card>
      </div>

      <DataTable
        caption="Lines"
        headers={['Item', 'Amount']}
        align={['left', 'right']}
        empty="No lines on this order."
        rows={o.lines.map((l) => ({ key: l.id, cells: [l.description, formatCents(l.amountCents)] }))}
      />
      <DataTable
        caption="Walks"
        headers={['When', 'Service', 'State', 'Walker']}
        empty="No walks linked to this order."
        rows={o.shifts.map((x) => ({
          key: x.id,
          cells: [nyDateTime(x.start), x.service, x.state, x.walkerName ?? 'Not claimed'],
        }))}
      />
      <DataTable
        caption="Refunds"
        headers={['When', 'Amount', 'To', 'Reason', 'By']}
        align={['left', 'right', 'left', 'left', 'left']}
        empty="No refunds."
        rows={o.refunds.map((r) => ({
          key: r.id,
          cells: [nyDateTime(r.createdAt), formatCents(r.amountCents), r.destination === 'card' ? 'Card' : 'Credit', r.reason, r.issuedBy ?? 'Stripe'],
        }))}
      />
    </>
  )
}
