import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { formatCents, localDate } from '@opc/core'
import { Badge, Banner, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { incidentLabel, isIncidentType, outcomeLabel, SEVERITY_LABELS } from '@/lib/incidentTypes'
import { loadIncident, type IncidentAction } from '@/server/incidents'
import { nyDateTime } from '@/components/admin/DataTable'
import { Countdown } from '@/components/admin/ops/Countdown'
import { IncidentChecklist } from '@/components/admin/ops/IncidentChecklist'
import { AcknowledgeButton, IncidentContact, IncidentNote, ResolveIncident, TicketLink } from '@/components/admin/ops/IncidentControls'

export const metadata: Metadata = { title: 'Incident', robots: { index: false } }

const TONE = { emergency: 'danger', urgent: 'warning', info: 'neutral' } as const

const ACTION_WORDS: Record<string, string> = {
  reported: 'Reported',
  acknowledged: 'Acknowledged',
  escalated: 'Escalated to on-call',
  note: 'Note',
  checklist: 'Checklist',
  owner_message: 'Message to the owner',
  walker_message: 'Message to the walker',
  call_owner: 'Called the owner',
  call_walker: 'Called the walker',
  ticket_linked: 'Support ticket linked',
  shift_released: 'Walk re-opened',
  resolved: 'Resolved',
}

function actionDetail(a: IncidentAction): string {
  if (a.kind === 'checklist') return `${a.data.done === false ? 'Unticked' : 'Ticked'}: ${a.body ?? ''}`
  if (a.kind === 'resolved') return `${outcomeLabel(String(a.data.outcome ?? ''))}. ${a.body ?? ''}`
  if (a.kind === 'ticket_linked') return a.data.ticket_id ? 'Linked to a support ticket' : 'Ticket unlinked'
  return a.body ?? ''
}

/** The latest state of each checklist step, from the log. */
function ticked(actions: IncidentAction[]): string[] {
  const state = new Map<string, boolean>()
  for (const a of actions) if (a.kind === 'checklist' && a.body) state.set(a.body, a.data.done !== false)
  return [...state].filter(([, on]) => on).map(([k]) => k)
}

/** D-03 incident detail: timeline, reporter, dog and owner, location, photos, actions log, and P-24. */
export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin()
  const { id } = await params
  const cfg = await getConfig()
  const i = await loadIncident(s.userId, id, cfg.incidents.ackMinutes)
  if (!i) notFound()
  const resolved = i.status === 'resolved'
  const h = i.household
  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/admin/incidents" className="text-small underline underline-offset-4">
          All incidents
        </a>
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="font-serif text-title">{incidentLabel(i.type)}</h1>
          <Badge tone={TONE[i.severity]}>{SEVERITY_LABELS[i.severity]}</Badge>
        </div>
        <p className="text-small text-secondary">
          Reported {nyDateTime(i.createdAt)} by {i.reporter ?? 'unknown'}
          {i.clientReportedAt && Math.abs(new Date(i.clientReportedAt).getTime() - new Date(i.createdAt).getTime()) > 60_000
            ? `. Written ${nyDateTime(i.clientReportedAt)} and sent when the phone was back online.`
            : '.'}
        </p>
      </div>

      {i.status === 'open' ? (
        <Banner
          tone="error"
          title="Waiting for acknowledgement"
          action={<AcknowledgeButton incidentId={i.id} />}
        >
          {i.escalatesAt ? (
            <>
              The on-call phone gets a text in <Countdown to={i.escalatesAt} doneText="a moment" />.
            </>
          ) : i.escalatedAt ? (
            `The on-call phone was texted at ${nyDateTime(i.escalatedAt)}.`
          ) : (
            'Info reports do not escalate. Acknowledge it when you have read it.'
          )}
        </Banner>
      ) : null}
      {resolved ? (
        <Banner tone="success" title={`Resolved ${nyDateTime(i.resolvedAt)}`}>
          {[outcomeLabel(i.outcome), i.resolutionNote].map((x) => (x ?? '').trim().replace(/[.]+$/, '')).filter(Boolean).join('. ')}
          {i.followUp ? '. A follow-up task was added.' : '.'} This record cannot be changed.
        </Banner>
      ) : null}

      <div className="grid gap-lg lg:grid-cols-3">
        <div className="flex flex-col gap-lg lg:col-span-2">
          <Card as="section" aria-labelledby="what-heading" className="flex flex-col gap-sm">
            <h2 id="what-heading" className="text-heading">
              What happened
            </h2>
            <p className="whitespace-pre-wrap text-body">{i.note}</p>
            {i.lat != null && i.lng != null ? (
              <p className="text-small">
                Location: {i.lat.toFixed(5)}, {i.lng.toFixed(5)}.{' '}
                <a className="underline underline-offset-4" href={`https://www.openstreetmap.org/?mlat=${i.lat}&mlon=${i.lng}#map=18/${i.lat}/${i.lng}`} rel="noreferrer" target="_blank">
                  Open the map
                </a>
              </p>
            ) : (
              <p className="text-small text-secondary">No location was attached.</p>
            )}
            {i.photos.length ? (
              <div className="flex flex-col gap-xs">
                <h3 className="font-sans text-label uppercase text-secondary">Photos ({i.photos.length})</h3>
                <ul className="list-disc pl-lg text-small">
                  {i.photos.map((p) => (
                    <li key={p}>{p.split('/').pop()}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>

          {isIncidentType(i.type) ? (
            <Card as="section" className="flex flex-col gap-sm">
              <IncidentChecklist incidentId={i.id} type={i.type} done={ticked(i.actions)} locked={resolved} />
            </Card>
          ) : null}

          <Card as="section" aria-labelledby="log-heading" className="flex flex-col gap-md">
            <h2 id="log-heading" className="text-heading">
              Timeline
            </h2>
            {i.actions.length === 0 ? <p className="text-small text-secondary">Nothing logged yet. Calls, messages and checklist ticks appear here as they happen.</p> : null}
            <ol className="flex flex-col gap-sm border-l border-default pl-md empty:hidden">
              {i.actions.map((a) => (
                <li key={a.id} className="flex flex-col">
                  <span className="text-small font-bold">
                    {ACTION_WORDS[a.kind] ?? a.kind}
                    <span className="font-normal text-secondary">
                      {' '}
                      {nyDateTime(a.at)}
                      {a.actor ? `, ${a.actor}` : ''}
                    </span>
                  </span>
                  {actionDetail(a) ? <span className="whitespace-pre-wrap text-small">{actionDetail(a)}</span> : null}
                </li>
              ))}
            </ol>
            <IncidentNote incidentId={i.id} locked={resolved} />
          </Card>
        </div>

        <div className="flex flex-col gap-lg">
          {!resolved ? (
            <Card as="section" className="flex flex-col gap-sm">
              <ResolveIncident incidentId={i.id} />
            </Card>
          ) : null}
          <IncidentContact
            incidentId={i.id}
            locked={resolved}
            owner={h ? { name: h.ownerName, phone: h.ownerPhone } : null}
            walker={i.walker ? { name: i.walker.name, phone: i.walker.phone } : null}
          />
          {i.shift ? (
            <Card as="section" aria-labelledby="walk-heading" className="flex flex-col gap-xs">
              <h2 id="walk-heading" className="text-heading">
                The walk
              </h2>
              <p className="text-small">
                {i.shift.service} for {i.dogs}, {nyDateTime(i.shift.start)}
              </p>
              {i.shift.address ? <p className="text-small">{i.shift.address}</p> : null}
              <p className="text-small text-secondary">Walker: {i.walker?.name ?? 'none'}</p>
              <a href={`/admin/schedule?date=${localDate(new Date(i.shift.start), cfg.timezone)}&shift=${i.shift.id}`} className="text-small underline underline-offset-4">
                Open in the schedule
              </a>
            </Card>
          ) : null}
          {h ? (
            <Card as="section" aria-labelledby="owner-heading" className="flex flex-col gap-xs">
              <h2 id="owner-heading" className="text-heading">
                Owner and emergency details
              </h2>
              <p className="text-small">
                {h.ownerName ?? 'Owner'}
                {h.ownerPhone ? `, ${h.ownerPhone}` : ''}
              </p>
              {h.ownerEmail ? <p className="text-small text-secondary">{h.ownerEmail}</p> : null}
              <p className="text-small">
                Emergency contact: {h.emergencyName ?? 'not given'}
                {h.emergencyPhone ? `, ${h.emergencyPhone}` : ''}
              </p>
              <p className="text-small">
                Emergency vet: {h.vetAuthorized ? `allowed, up to ${formatCents(h.vetLimitCents ?? 0)}` : 'not allowed without the owner'}
              </p>
              {i.dogDetails.map((d) => (
                <p key={d.name} className="text-small">
                  {d.name}: vet {d.vetName ?? 'not given'}
                  {d.vetPhone ? `, ${d.vetPhone}` : ''}. Microchip {d.microchip ?? 'not given'}.
                </p>
              ))}
              <a href={`/admin/customers/${h.id}`} className="text-small underline underline-offset-4">
                Open the customer
              </a>
            </Card>
          ) : null}
          <Card as="section" className="flex flex-col gap-sm">
            <TicketLink incidentId={i.id} tickets={i.tickets} current={i.supportTicketId} locked={resolved} />
          </Card>
        </div>
      </div>
    </>
  )
}
