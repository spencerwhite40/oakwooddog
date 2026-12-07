import type { Metadata } from 'next'
import { Badge, Button, TextField } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { searchCustomers } from '@/server/adminCustomersData'
import { DataTable, nyDate } from '@/components/admin/DataTable'

export const metadata: Metadata = { title: 'Customers', robots: { index: false } }

const MEET: Record<string, string> = { none: 'Not booked', requested: 'Requested', scheduled: 'Scheduled', done: 'Done' }

/** D-05 customers (WP-2.10): search households by owner, email, phone, address or dog name. */
export default async function CustomersAdmin({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const s = await requireAdmin()
  const q = ((await searchParams).q ?? '').slice(0, 100)
  const rows = await searchCustomers(s.userId, q)
  return (
    <>
      <h1 className="font-serif text-title">Customers</h1>
      <form method="get" role="search" className="flex flex-col gap-sm md:flex-row md:items-end">
        <TextField id="customer-q" name="q" type="search" label="Search" help="Name, email, phone, address or a dog's name." defaultValue={q} />
        <div>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </div>
      </form>
      <DataTable
        caption={q ? `Households matching “${q}” (${rows.length})` : `Newest households (${rows.length})`}
        headers={['Owner', 'Dogs', 'Address', 'Intake', 'Meet and greet', 'Plan', 'Joined']}
        empty={q ? 'No household matches that search.' : 'No households yet.'}
        rows={rows.map((r) => ({
          key: r.householdId,
          cells: [
            <span key="o" className="flex flex-col">
              <a href={`/admin/customers/${r.householdId}`} className="font-bold underline underline-offset-4">
                {r.ownerName}
              </a>
              <span className="text-secondary">{r.email}</span>
              {r.phone ? <span className="text-secondary">{r.phone}</span> : null}
            </span>,
            r.dogNames.join(', ') || 'None yet',
            <span key="a" className="flex flex-col gap-xs">
              {r.address ?? 'Not given'}
              {r.address && !r.inServiceArea ? <Badge tone="warning">Outside area</Badge> : null}
            </span>,
            r.intakeDone ? <Badge tone="success">Done</Badge> : <Badge tone="neutral">Not finished</Badge>,
            MEET[r.meetGreetStatus] ?? r.meetGreetStatus,
            r.planStatus ?? 'None',
            <span key="j" className="whitespace-nowrap">{nyDate(r.createdAt)}</span>,
          ],
        }))}
      />
    </>
  )
}
