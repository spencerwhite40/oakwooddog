'use client'

import { useState, useTransition } from 'react'
import { Banner, Button, Card, RadioGroup, Select, TextArea, TextField, useToast } from '@opc/ui'
import {
  approveWalkerAccount,
  decideApplication,
  reactivateWalker,
  recordBackgroundCheck,
  saveWalkerNotes,
  suspendWalker,
  voidStrike,
} from '@/server/adminWalkers'
import { BACKGROUND_LABEL, BACKGROUND_RESULTS, CONFIRM_WORD } from '@/server/adminRecordsTypes'
import { DATETIME } from './styles'
import { TypedConfirmButton } from './TypedConfirm'

type Errors = Record<string, string>

/** D-06 application review: set an interview, approve, or decline with a reason and a message. */
export function ApplicationDecision({ applicationId, name, hasAccount }: { applicationId: string; name: string; hasAccount: boolean }) {
  const [decision, setDecision] = useState<'interview' | 'approved' | 'declined'>('approved')
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const [at, setAt] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [done, setDone] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (done) return <Banner tone="success">{done}</Banner>
  return (
    <form
      className="flex flex-col gap-md"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await decideApplication({ applicationId, decision, reason, message: message || undefined, interviewAt: at })
          if (!r.ok) return setErrors({ ...(r.fields ?? {}), form: r.message })
          setErrors({})
          setDone(
            decision === 'interview'
              ? `Interview set. ${name} got an email with the time.`
              : decision === 'declined'
                ? `Declined. ${name} got your message by email.`
                : r.data?.invited
                  ? `Approved. ${name} got an email with a link to create a walker account.`
                  : `Approved. ${name}'s walker account is now approved.`,
          )
        })
      }}
    >
      {errors.form ? <Banner tone="error">{errors.form}</Banner> : null}
      <RadioGroup
        legend="Decision"
        name={`decision-${applicationId}`}
        value={decision}
        onChange={(v) => setDecision(v as typeof decision)}
        options={[
          { value: 'approved', label: hasAccount ? 'Approve the account' : 'Approve and send an account invite' },
          { value: 'interview', label: 'Set an interview' },
          { value: 'declined', label: 'Decline' },
        ]}
      />
      {decision === 'interview' ? (
        <label className="flex flex-col gap-xs" htmlFor={`at-${applicationId}`}>
          <span className="text-body font-bold text-primary">Interview time (Oakwood time)</span>
          <input
            id={`at-${applicationId}`}
            type="datetime-local"
            className={DATETIME}
            value={at}
            onChange={(e) => setAt(e.target.value)}
            aria-invalid={errors.interviewAt ? true : undefined}
            aria-describedby={errors.interviewAt ? `at-${applicationId}-error` : undefined}
          />
          {errors.interviewAt ? (
            <span id={`at-${applicationId}-error`} className="text-small text-danger">
              {errors.interviewAt}
            </span>
          ) : null}
        </label>
      ) : (
        <TextField id={`reason-${applicationId}`} label="Reason (for the audit log)" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
      )}
      <TextArea
        id={`message-${applicationId}`}
        label={decision === 'declined' ? 'Message to the applicant' : 'Message to the applicant (optional)'}
        help={decision === 'declined' ? 'Plain words. This is the reason they read.' : 'Added to the email.'}
        required={decision === 'declined'}
        rows={3}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        error={errors.message}
      />
      <div>
        <Button type="submit" variant={decision === 'declined' ? 'danger' : 'primary'} loading={pending}>
          {decision === 'interview' ? 'Send interview invite' : decision === 'declined' ? 'Decline application' : 'Approve walker'}
        </Button>
      </div>
    </form>
  )
}

/** A walker account waiting for approval. */
export function ApproveAccountButton({ walkerId }: { walkerId: string }) {
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Button
      variant="secondary"
      loading={pending}
      onClick={() =>
        start(async () => {
          const r = await approveWalkerAccount({ walkerId })
          toast.show(r.ok ? 'Walker approved. They get an email.' : r.message, r.ok ? 'success' : 'error')
        })
      }
    >
      Approve walker
    </Button>
  )
}

/** P-25 suspend, or bring an inactive walker back. */
export function WalkerStatusControl({ walkerId, name, status, claimedWalks }: { walkerId: string; name: string; status: string; claimedWalks: number }) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  if (status === 'deactivated') {
    return (
      <form
        className="flex flex-col gap-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await reactivateWalker({ walkerId, reason })
            setError(r.ok ? undefined : (r.fields?.reason ?? r.message))
            if (r.ok) toast.show(`${name} is active again`, 'success')
          })
        }}
      >
        <TextField id="reactivate-reason" label="Reason to reactivate" required value={reason} onChange={(e) => setReason(e.target.value)} error={error} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Reactivate walker
          </Button>
        </div>
      </form>
    )
  }
  return (
    <TypedConfirmButton
      id="suspend"
      buttonLabel="Suspend walker"
      title={`Suspend ${name}?`}
      word={CONFIRM_WORD.suspend}
      confirmLabel="Suspend walker"
      consequences={[
        `${name} cannot sign in to take walks or see the board.`,
        claimedWalks > 0 ? `${claimedWalks} claimed walk${claimedWalks === 1 ? '' : 's'} go back on the board for other walkers.` : 'They have no claimed walks to release.',
        'They get an email saying the account is paused.',
      ]}
      onConfirm={async (r, confirm) => {
        const out = await suspendWalker({ walkerId, reason: r, confirm })
        if (out.ok) toast.show(`${name} is suspended`, 'success')
        return out
      }}
    />
  )
}

/** Documents tab: record the ID and background check. */
export function BackgroundCheckForm({ walkerId, date, result }: { walkerId: string; date: string | null; result: string | null }) {
  const [d, setD] = useState(date ?? '')
  const [res, setRes] = useState(result ?? '')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <form
      className="flex flex-col gap-md md:flex-row md:items-end"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await recordBackgroundCheck({ walkerId, date: d, result: res, note: note || undefined })
          setErrors(r.ok ? {} : (r.fields ?? { date: r.message }))
          if (r.ok) toast.show('Background check saved', 'success')
        })
      }}
    >
      <TextField id="bg-date" type="date" label="Date checked" required value={d} onChange={(e) => setD(e.target.value)} error={errors.date} />
      <Select
        id="bg-result"
        label="Result"
        required
        placeholder="Pick a result"
        value={res}
        onChange={(e) => setRes(e.target.value)}
        options={BACKGROUND_RESULTS.map((v) => ({ value: v, label: BACKGROUND_LABEL[v] ?? v }))}
        error={errors.result}
      />
      <TextField id="bg-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div>
        <Button type="submit" variant="secondary" loading={pending}>
          Save check
        </Button>
      </div>
    </form>
  )
}

/** Standing tab: void one strike with a reason (an upheld appeal). */
export function VoidStrikeForm({ walkerId, strikeId, label }: { walkerId: string; strikeId: string; label: string }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const toast = useToast()
  if (!open)
    return (
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Void {label}
      </Button>
    )
  return (
    <form
      className="flex flex-col gap-sm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await voidStrike({ walkerId, strikeId, reason })
          setError(r.ok ? undefined : (r.fields?.reason ?? r.message))
          if (r.ok) {
            setOpen(false)
            toast.show('Strike voided and its deduction waived', 'success')
          }
        })
      }}
    >
      <TextField id={`void-${strikeId}`} label="Why void it" required value={reason} onChange={(e) => setReason(e.target.value)} error={error} />
      <div className="flex gap-sm">
        <Button type="submit" variant="secondary" loading={pending}>
          Void strike
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

/** Notes tab. */
export function WalkerNotes({ walkerId, notes }: { walkerId: string; notes: string }) {
  const [value, setValue] = useState(notes)
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Card as="section" aria-labelledby="walker-notes" className="flex flex-col gap-md">
      <h2 id="walker-notes" className="text-heading">
        Internal notes
      </h2>
      <form
        className="flex flex-col gap-md"
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await saveWalkerNotes({ walkerId, notes: value })
            setError(r.ok ? undefined : (r.fields?.notes ?? r.message))
            if (r.ok) toast.show('Notes saved', 'success')
          })
        }}
      >
        <TextArea id="walker-notes-text" label="Notes" help="Admins only. The walker never sees these." rows={6} value={value} onChange={(e) => setValue(e.target.value)} error={error} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Save notes
          </Button>
        </div>
      </form>
    </Card>
  )
}
