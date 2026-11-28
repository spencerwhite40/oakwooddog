'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Checkbox, Dialog, Select, TextArea, buttonClasses, useToast } from '@opc/ui'
import { INCIDENT_OUTCOMES } from '@/lib/incidentTypes'
import { acknowledgeIncident, linkIncidentTicket, recordIncidentAction, resolveIncident } from '@/server/adminIncidentActions'

type Person = { name: string | null; phone: string | null }

/** D-03 Acknowledge button: the one primary action while an incident is open. */
export function AcknowledgeButton({ incidentId }: { incidentId: string }) {
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Button
      loading={pending}
      onClick={() =>
        start(async () => {
          const r = await acknowledgeIncident(incidentId)
          toast.show(r.ok ? 'Acknowledged. The on-call escalation is stopped.' : r.message, r.ok ? 'success' : 'error')
        })
      }
    >
      Acknowledge
    </Button>
  )
}

/** Call buttons open the phone and log the call; message forms send a notice to the owner or the walker. */
export function IncidentContact({ incidentId, owner, walker, locked }: { incidentId: string; owner: Person | null; walker: Person | null; locked: boolean }) {
  const [to, setTo] = useState<'owner' | 'walker' | null>(null)
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const toast = useToast()

  const call = (who: 'owner' | 'walker', phone: string) => {
    start(async () => {
      const r = await recordIncidentAction({ incidentId, kind: who === 'owner' ? 'call_owner' : 'call_walker' })
      if (!r.ok) toast.show(r.message, 'error')
    })
    window.location.href = `tel:${phone}`
  }

  return (
    <Card as="section" aria-labelledby="contact-heading" className="flex flex-col gap-md">
      <h2 id="contact-heading" className="text-heading">
        Call or message
      </h2>
      <div className="flex flex-wrap gap-sm">
        {owner?.phone ? (
          <Button variant="secondary" disabled={locked} onClick={() => call('owner', owner.phone!)}>
            Call owner
          </Button>
        ) : null}
        {owner ? (
          <Button variant="secondary" disabled={locked} onClick={() => setTo('owner')}>
            Message owner
          </Button>
        ) : null}
        {walker?.phone ? (
          <Button variant="secondary" disabled={locked} onClick={() => call('walker', walker.phone!)}>
            Call walker
          </Button>
        ) : null}
        {walker ? (
          <Button variant="secondary" disabled={locked} onClick={() => setTo('walker')}>
            Message walker
          </Button>
        ) : null}
      </div>
      {owner?.phone || walker?.phone ? (
        <p className="text-small text-secondary">
          {owner?.phone ? `Owner ${owner.phone}. ` : ''}
          {walker?.phone ? `Walker ${walker.phone}.` : ''}
        </p>
      ) : null}
      <Dialog
        open={to !== null}
        onClose={() => setTo(null)}
        title={to === 'owner' ? `Message ${owner?.name ?? 'the owner'}` : `Message ${walker?.name ?? 'the walker'}`}
        description="Sent to them as a notification in the app. Call them for anything urgent."
        footer={
          <>
            <Button variant="ghost" onClick={() => setTo(null)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              onClick={() =>
                start(async () => {
                  const r = await recordIncidentAction({ incidentId, kind: to === 'owner' ? 'owner_message' : 'walker_message', body })
                  if (r.ok) {
                    toast.show('Message sent', 'success')
                    setBody('')
                    setError(undefined)
                    setTo(null)
                  } else setError(r.fields?.body ?? r.message)
                })
              }
            >
              Send message
            </Button>
          </>
        }
      >
        <TextArea id="incident-message" label="Message" rows={4} value={body} onChange={(e) => setBody(e.target.value)} error={error} />
      </Dialog>
    </Card>
  )
}

export function IncidentNote({ incidentId, locked }: { incidentId: string; locked: boolean }) {
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const toast = useToast()
  if (locked) return null
  return (
    <form
      className="flex flex-col gap-sm"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await recordIncidentAction({ incidentId, kind: 'note', body })
          if (r.ok) {
            setBody('')
            setError(undefined)
            toast.show('Note added', 'success')
          } else setError(r.fields?.body ?? r.message)
        })
      }}
    >
      <TextArea id="incident-note" label="Add to the log" help="Admins only." rows={3} value={body} onChange={(e) => setBody(e.target.value)} error={error} />
      <div>
        <Button type="submit" variant="secondary" loading={pending}>
          Add note
        </Button>
      </div>
    </form>
  )
}

export function TicketLink({ incidentId, tickets, current, locked }: { incidentId: string; tickets: { id: string; subject: string }[]; current: string | null; locked: boolean }) {
  const [value, setValue] = useState(current ?? '')
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <div className="flex flex-col gap-sm">
      <Select
        id="incident-ticket"
        label="Support ticket"
        value={value}
        disabled={locked || pending}
        onChange={(e) => {
          const v = e.target.value
          setValue(v)
          start(async () => {
            const r = await linkIncidentTicket(incidentId, v || null)
            toast.show(r.ok ? (v ? 'Ticket linked' : 'Ticket unlinked') : r.message, r.ok ? 'success' : 'error')
          })
        }}
        options={[{ value: '', label: tickets.length ? 'No ticket' : 'No tickets for this customer' }, ...tickets.map((t) => ({ value: t.id, label: t.subject }))]}
      />
      {value ? (
        <a href={`/admin/support/${value}`} className={buttonClasses('ghost')}>
          Open the ticket
        </a>
      ) : null}
    </div>
  )
}

/** P-24 Resolve incident: outcome, note, follow-up task, notify parties. */
export function ResolveIncident({ incidentId }: { incidentId: string }) {
  const [open, setOpen] = useState(false)
  const [outcome, setOutcome] = useState('')
  const [note, setNote] = useState('')
  const [followUp, setFollowUp] = useState(false)
  const [notify, setNotify] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Resolve incident
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        dismissible={false}
        title="Resolve incident"
        description="A resolved incident is kept as it is and cannot be changed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              onClick={() =>
                start(async () => {
                  const r = await resolveIncident({ incidentId, outcome, note, followUp, notify })
                  if (r.ok) {
                    toast.show(followUp ? 'Resolved. A follow-up task is on the board.' : 'Resolved', 'success')
                    setOpen(false)
                  } else setErrors(r.fields ?? { note: r.message })
                })
              }
            >
              Resolve incident
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-md">
          <Select
            id="resolve-outcome"
            label="Outcome"
            placeholder="Pick the outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            options={INCIDENT_OUTCOMES.map((o) => ({ value: o.value, label: o.label }))}
            error={errors.outcome}
          />
          <TextArea id="resolve-note" label="Resolution note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
          <Checkbox id="resolve-follow" label="Add a follow-up task for tomorrow" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} />
          <Checkbox id="resolve-notify" label="Tell the owner and the walker it is closed" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        </div>
      </Dialog>
    </>
  )
}
