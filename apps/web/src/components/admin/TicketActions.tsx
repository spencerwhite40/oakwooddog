'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Select, TextArea, useToast } from '@opc/ui'
import { addInternalNote, assignTicket, replyToTicket, setTicketStatus } from '@/server/adminSupport'

/** A few starting points for common answers. Admin edits before sending. */
const CANNED = [
  { value: '', label: 'Start from a saved reply' },
  { value: 'Thanks for letting us know. I am looking into this now and will write back today.', label: 'Looking into it' },
  { value: 'I have added a credit to your account for this. It applies to your next charge automatically.', label: 'Credit added' },
  { value: 'You can move or cancel a walk from the Walks tab. Cancelling 24 hours ahead is always free.', label: 'Moving a walk' },
  { value: 'I am glad that is sorted. I will close this ticket now; just reply if anything else comes up.', label: 'Closing' },
]

/** D-10 reply (emailed and appended), internal note (admins only), assign and status. */
export function TicketActions({ ticketId, status, assignedId, admins, email }: { ticketId: string; status: string; assignedId: string | null; admins: { id: string; name: string }[]; email: string }) {
  const [reply, setReply] = useState('')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()

  return (
    <div className="flex flex-col gap-md">
      <Card as="section" aria-labelledby="reply-heading" className="flex flex-col gap-md">
        <h2 id="reply-heading" className="text-heading">
          Reply
        </h2>
        <form
          className="flex flex-col gap-md"
          onSubmit={(e) => {
            e.preventDefault()
            start(async () => {
              const r = await replyToTicket(ticketId, reply)
              if (r.ok) {
                setReply('')
                setErrors({})
                toast.show(`Reply sent to ${email}`, 'success')
              } else setErrors(r.fields ?? { body: r.message })
            })
          }}
        >
          <Select id="canned" label="Saved replies" value="" onChange={(e) => e.target.value && setReply((r) => (r ? `${r}\n\n${e.target.value}` : e.target.value))} options={CANNED} />
          <TextArea id="reply-body" label="Your reply" help={`Emailed to ${email} and added to the thread.`} rows={6} value={reply} onChange={(e) => setReply(e.target.value)} error={errors.body} />
          <div>
            <Button type="submit" loading={pending}>
              Send reply
            </Button>
          </div>
        </form>
      </Card>

      <Card as="section" aria-labelledby="note-heading" className="flex flex-col gap-md bg-warning-tint">
        <h2 id="note-heading" className="text-heading">
          Internal note
        </h2>
        <form
          className="flex flex-col gap-md"
          onSubmit={(e) => {
            e.preventDefault()
            start(async () => {
              const r = await addInternalNote(ticketId, note)
              if (r.ok) {
                setNote('')
                setErrors({})
                toast.show('Note added', 'success')
              } else setErrors(r.fields ?? { note: r.message })
            })
          }}
        >
          <TextArea id="note-body" label="Note" help="Admins only. Never shown or emailed to the customer." rows={3} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
          <div>
            <Button type="submit" variant="secondary" loading={pending}>
              Add note
            </Button>
          </div>
        </form>
      </Card>

      <Card as="section" aria-labelledby="manage-heading" className="flex flex-col gap-md">
        <h2 id="manage-heading" className="text-heading">
          Manage
        </h2>
        <Select
          id="assign"
          label="Assigned to"
          defaultValue={assignedId ?? ''}
          disabled={pending}
          options={[{ value: '', label: 'Nobody' }, ...admins.map((a) => ({ value: a.id, label: a.name }))]}
          onChange={(e) => {
            const v = e.target.value || null
            start(async () => {
              const r = await assignTicket(ticketId, v)
              toast.show(r.ok ? 'Assignment saved' : r.message, r.ok ? 'success' : 'error')
            })
          }}
        />
        <Select
          id="status"
          label="Status"
          defaultValue={status}
          disabled={pending}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'waiting', label: 'Waiting on customer' },
            { value: 'resolved', label: 'Resolved' },
          ]}
          onChange={(e) => {
            const v = e.target.value
            start(async () => {
              const r = await setTicketStatus(ticketId, v)
              toast.show(r.ok ? 'Status saved' : r.message, r.ok ? 'success' : 'error')
            })
          }}
        />
      </Card>
    </div>
  )
}
