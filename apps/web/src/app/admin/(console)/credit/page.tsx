import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadCreditScreen } from '@/server/adminCreditData'
import { CREDIT_REASON_LABEL } from '@/server/adminCreditReasons'
import { CreditForm } from '@/components/admin/CreditForm'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'

export const metadata: Metadata = { title: 'Credit', robots: { index: false } }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** D-08 / P-20 credit (WP-2.14 admin part): grant or adjust with a reason, and the ledger with who and why. */
export default async function CreditAdmin({ searchParams }: { searchParams: Promise<{ household?: string }> }) {
  const s = await requireAdmin()
  const raw = (await searchParams).household ?? ''
  const householdId = UUID.test(raw) ? raw : undefined
  const cfg = await getConfig()
  const { ledger, households } = await loadCreditScreen(s.userId, householdId)
  const name = householdId ? households.find((h) => h.id === householdId)?.label : undefined
  return (
    <>
      <h1 className="font-serif text-title">Credit</h1>
      <CreditForm households={households} initialHousehold={householdId ?? ''} confirmAboveCents={cfg.credits.adminGrantConfirmAboveCents} />
      <DataTable
        caption={name ? `Ledger for ${name}` : 'Newest ledger entries'}
        headers={['When', 'Customer', 'Change', 'Reason', 'Note', 'By']}
        align={['left', 'left', 'right', 'left', 'left', 'left']}
        empty="No credit entries yet."
        rows={ledger.map((r) => ({
          key: String(r.id),
          cells: [
            nyDateTime(r.createdAt),
            <a key="c" href={`/admin/customers/${r.householdId}`} className="underline underline-offset-4">
              {r.ownerName}
            </a>,
            <span key="d" className={r.deltaCents < 0 ? 'text-danger' : 'text-success'}>
              {r.deltaCents > 0 ? '+' : ''}
              {formatCents(r.deltaCents)}
            </span>,
            CREDIT_REASON_LABEL[r.reason] ?? r.reason,
            r.note ?? '',
            r.by ?? 'System',
          ],
        }))}
      />
      {householdId ? (
        <a href="/admin/credit" className="text-small underline underline-offset-4">
          Show every customer
        </a>
      ) : null}
    </>
  )
}
