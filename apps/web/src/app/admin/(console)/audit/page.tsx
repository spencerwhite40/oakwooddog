import type { Metadata } from 'next'
import { Button, Select, TextField } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { AUDIT_PAGE, auditFacets, parseAuditFilters, searchAudit } from '@/server/adminAuditData'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'

export const metadata: Metadata = { title: 'Audit log', robots: { index: false } }

const words = (s: string) => s.replace(/_/g, ' ')

function Change({ label, value }: { label: string; value: unknown }) {
  if (value == null) return null
  return (
    <details>
      <summary className="min-h-tap cursor-pointer text-small">{label}</summary>
      <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-card bg-page p-sm text-small">{JSON.stringify(value, null, 2)}</pre>
    </details>
  )
}

/** D-16 audit log: read only. Every admin change and system job writes here; nothing can edit or delete a row. */
export default async function AuditAdmin({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireAdmin()
  const f = parseAuditFilters(await searchParams)
  const [rows, facets] = [await searchAudit(s.userId, f), await auditFacets(s.userId)]
  const filtered = Object.values(f).some(Boolean)
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Audit log</h1>
        <p className="text-body text-secondary">Every change made by an admin or a system job. Rows cannot be edited or removed.</p>
      </div>
      <form method="get" role="search" aria-label="Filter the audit log" className="grid grid-cols-1 gap-sm md:grid-cols-3 lg:grid-cols-6 lg:items-end">
        <TextField id="audit-actor" name="actor" type="search" label="Who" help="Name or email, or system." defaultValue={f.actor} />
        <Select id="audit-action" name="action" label="Action" defaultValue={f.action} options={[{ value: '', label: 'Any action' }, ...facets.actions.map((a) => ({ value: a, label: words(a) }))]} />
        <Select id="audit-entity" name="entity" label="Record type" defaultValue={f.entity} options={[{ value: '', label: 'Any type' }, ...facets.entities.map((e) => ({ value: e, label: words(e) }))]} />
        <TextField id="audit-target" name="target" type="search" label="Record id" defaultValue={f.target} />
        <TextField id="audit-from" name="from" type="date" label="From" defaultValue={f.from} />
        <TextField id="audit-to" name="to" type="date" label="To" defaultValue={f.to} />
        <div className="flex flex-wrap gap-sm">
          <Button type="submit" variant="secondary">
            Filter
          </Button>
          {filtered ? (
            <a href="/admin/audit" className="inline-flex min-h-tap items-center text-small underline underline-offset-4">
              Clear
            </a>
          ) : null}
          <a href={`/admin/audit/export${qs ? `?${qs}` : ''}`} className="inline-flex min-h-tap items-center text-small underline underline-offset-4">
            Download CSV
          </a>
        </div>
      </form>
      <DataTable
        caption={`${filtered ? 'Matching entries' : 'Newest entries'} (${rows.length}${rows.length === AUDIT_PAGE ? `, showing the newest ${AUDIT_PAGE}` : ''})`}
        headers={['When', 'Who', 'Action', 'Record', 'Reason', 'Change']}
        empty={filtered ? 'Nothing matches those filters.' : 'Nothing logged yet.'}
        rows={rows.map((r) => ({
          key: r.id,
          cells: [
            nyDateTime(r.createdAt),
            r.actorName,
            words(r.action),
            <span key="t" className="flex flex-col">
              <span>{words(r.entity)}</span>
              {r.entityId ? <span className="break-all text-secondary">{r.entityId}</span> : null}
            </span>,
            r.reason ?? '',
            <span key="c" className="flex flex-col gap-xs">
              <Change label="Before" value={r.before} />
              <Change label="After" value={r.after} />
            </span>,
          ],
        }))}
      />
    </>
  )
}
