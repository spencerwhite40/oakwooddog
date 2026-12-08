import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Badge, Button, Select, TextField } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { parseOrderFilters, searchOrders } from '@/server/adminOrdersData'
import { ORDER_KIND_LABEL, ORDER_STATUSES, ORDER_STATUS_LABEL } from '@/server/adminRecordsTypes'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'

export const metadata: Metadata = { title: 'Orders', robots: { index: false } }

const TONE: Record<string, 'neutral' | 'success' | 'warning' | 'danger'> = {
  pending: 'neutral',
  paid: 'success',
  failed: 'danger',
  refunded: 'warning',
  partially_refunded: 'warning',
}

/** D-07 orders and billing: every order with filters; open one to see its lines, payment and refunds. */
export default async function OrdersAdmin({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const s = await requireAdmin()
  const f = parseOrderFilters(await searchParams)
  const rows = await searchOrders(s.userId, f)
  const filtered = Object.values(f).some(Boolean)
  const solo = (await getConfig()).solo.enabled
  return (
    <>
      <h1 className="font-serif text-title">Orders</h1>
      <form
        method="get"
        role="search"
        aria-label="Filter orders"
        className="grid grid-cols-1 gap-sm md:grid-cols-3 lg:grid-cols-6 lg:items-end"
      >
        <TextField
          id="order-q"
          name="q"
          type="search"
          label="Owner, email, dog or order"
          defaultValue={f.q}
        />
        {solo ? null : (
          <TextField
            id="order-walker"
            name="walker"
            type="search"
            label="Walker"
            defaultValue={f.walker}
          />
        )}
        <Select
          id="order-status"
          name="status"
          label="Status"
          defaultValue={f.status}
          options={[
            { value: '', label: 'Any status' },
            ...ORDER_STATUSES.map((v) => ({ value: v, label: ORDER_STATUS_LABEL[v]! })),
          ]}
        />
        <Select
          id="order-kind"
          name="kind"
          label="Kind"
          defaultValue={f.kind}
          options={[
            { value: '', label: 'Any kind' },
            ...Object.entries(ORDER_KIND_LABEL).map(([value, label]) => ({ value, label })),
          ]}
        />
        <TextField id="order-from" name="from" type="date" label="From" defaultValue={f.from} />
        <TextField id="order-to" name="to" type="date" label="To" defaultValue={f.to} />
        <div className="flex gap-sm">
          <Button type="submit" variant="secondary">
            Filter
          </Button>
          {filtered ? (
            <a
              href="/admin/orders"
              className="inline-flex min-h-tap items-center text-small underline underline-offset-4"
            >
              Clear
            </a>
          ) : null}
        </div>
      </form>
      <DataTable
        caption={`${filtered ? 'Matching orders' : 'Newest orders'} (${rows.length}${rows.length === 300 ? ', showing the first 300' : ''})`}
        headers={['When', 'Owner', 'What', 'Status', 'Total', 'Card', 'Credit used', 'Refunded']}
        align={['left', 'left', 'left', 'left', 'right', 'right', 'right', 'right']}
        empty={filtered ? 'No orders match those filters.' : 'No orders yet.'}
        rows={rows.map((o) => ({
          key: o.id,
          cells: [
            <a
              key="w"
              href={`/admin/orders/${o.id}`}
              className="whitespace-nowrap font-bold underline underline-offset-4"
            >
              {nyDateTime(o.createdAt)}
            </a>,
            <span key="o" className="flex flex-col">
              <a
                href={`/admin/customers/${o.householdId}`}
                className="underline underline-offset-4"
              >
                {o.ownerName}
              </a>
              {o.email ? <span className="text-secondary">{o.email}</span> : null}
            </span>,
            o.description ?? ORDER_KIND_LABEL[o.kind] ?? o.kind,
            <Badge key="s" tone={TONE[o.status] ?? 'neutral'}>
              {ORDER_STATUS_LABEL[o.status] ?? o.status}
            </Badge>,
            formatCents(o.amountCents),
            formatCents(o.cardCents),
            o.creditCents ? formatCents(o.creditCents) : <NoMoney key="c" />,
            o.refundedCents ? formatCents(o.refundedCents) : <NoMoney key="r" />,
          ],
        }))}
      />
    </>
  )
}

/** An empty money cell: a quiet dash, read out as "None", so a blank never looks like missing data. */
function NoMoney() {
  return (
    <span className="text-secondary">
      <span aria-hidden="true">–</span>
      <span className="sr-only">None</span>
    </span>
  )
}
