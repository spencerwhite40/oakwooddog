import type { Metadata } from 'next'
import { Badge, Button, Select } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { incidentLabel, SEVERITY_LABELS } from '@/lib/incidentTypes'
import { loadIncidents } from '@/server/incidents'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { shortAge } from '@/components/admin/sla'
import { Countdown } from '@/components/admin/ops/Countdown'

export const metadata: Metadata = { title: 'Incidents', robots: { index: false } }

const TONE = { emergency: 'danger', urgent: 'warning', info: 'neutral' } as const
const STATUS_WORDS = {
  open: 'Waiting for acknowledgement',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
} as const

/** D-03 list: open incidents first by severity, with age and the countdown to on-call escalation. */
export default async function IncidentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const s = await requireAdmin()
  const f = await searchParams
  const status = f.status === 'resolved' || f.status === 'all' ? f.status : 'open'
  const cfg = await getConfig()
  const rows = await loadIncidents(s.userId, { status })
  const now = new Date()
  return (
    <>
      <h1 className="font-serif text-title">Incidents</h1>
      <p className="max-w-prose text-body text-secondary">
        Acknowledge every urgent or emergency report within {cfg.incidents.ackMinutes} minutes. If
        one is still open after that, your on-call phone gets a text so it is never missed. Each
        incident lists the steps for its type.
      </p>
      <form method="get" className="flex flex-wrap items-end gap-md">
        <Select
          id="f-status"
          name="status"
          label="Show"
          defaultValue={status}
          options={[
            { value: 'open', label: 'Not resolved' },
            { value: 'resolved', label: 'Resolved' },
            { value: 'all', label: 'All' },
          ]}
        />
        <div>
          <Button type="submit" variant="secondary">
            Show
          </Button>
        </div>
      </form>
      <DataTable
        caption={`Incidents (${rows.length})`}
        headers={['Incident', 'Severity', 'Status', 'Age', 'Walk', 'Reported by']}
        empty="No incidents here. All clear."
        rows={rows.map((r) => {
          const escalatesAt =
            r.status === 'open' && r.severity !== 'info' && !r.escalatedAt
              ? new Date(
                  new Date(r.createdAt).getTime() + cfg.incidents.ackMinutes * 60_000,
                ).toISOString()
              : null
          return {
            key: r.id,
            cells: [
              <a
                key="t"
                href={`/admin/incidents/${r.id}`}
                className="font-bold underline underline-offset-4"
              >
                {incidentLabel(r.type)}
              </a>,
              <Badge key="s" tone={TONE[r.severity]}>
                {SEVERITY_LABELS[r.severity]}
              </Badge>,
              <span key="st" className="flex flex-col">
                {STATUS_WORDS[r.status]}
                {escalatesAt ? (
                  <span className="text-danger">
                    On-call in <Countdown to={escalatesAt} doneText="now" />
                  </span>
                ) : null}
                {r.status === 'open' && r.escalatedAt ? (
                  <span className="text-danger">On-call texted</span>
                ) : null}
              </span>,
              shortAge(r.createdAt, now),
              <span key="w" className="flex flex-col">
                {r.dogs ?? 'No walk'}
                <span className="text-secondary">
                  {r.owner ? `${r.owner}, ${nyDateTime(r.shiftStart)}` : ''}
                </span>
              </span>,
              r.reporter ?? 'Unknown',
            ],
          }
        })}
      />
    </>
  )
}
