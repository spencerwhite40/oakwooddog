'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Checkbox, Select, TextArea, TextField, useToast } from '@opc/ui'
import { saveHouseholdNotes, setAccessTestPassed, setHouseholdMeetGreet } from '@/server/adminCustomers'
import { DATETIME } from './styles'

type MeetGreet = 'none' | 'requested' | 'scheduled' | 'done'
const MEET_OPTIONS: { value: MeetGreet; label: string }[] = [
  { value: 'none', label: 'Not booked' },
  { value: 'requested', label: 'Requested' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'done', label: 'Done' },
]

/** Meet-and-greet status and time. Scheduling emails the owner a confirmation. */
export function MeetGreetControl({ householdId, status, at }: { householdId: string; status: MeetGreet; at: string }) {
  const [value, setValue] = useState<MeetGreet>(status)
  const [when, setWhen] = useState(at)
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Card as="section" aria-labelledby="mg-heading" className="flex flex-col gap-md">
      <h2 id="mg-heading" className="text-heading">
        Meet and greet
      </h2>
      <form
        className="flex flex-col gap-md"
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await setHouseholdMeetGreet(householdId, value, when, note)
            if (r.ok) {
              setErrors({})
              setNote('')
              toast.show(value === 'scheduled' ? 'Scheduled. The owner gets a confirmation email.' : 'Meet and greet updated', 'success')
            } else setErrors(r.fields ?? { status: r.message })
          })
        }}
      >
        <Select id="mg-status" label="Status" value={value} onChange={(e) => setValue(e.target.value as MeetGreet)} options={MEET_OPTIONS} error={errors.status} />
        {value === 'scheduled' || value === 'done' ? (
          <label className="flex flex-col gap-xs" htmlFor="mg-at">
            <span className="text-body font-bold text-primary">Date and time (Oakwood time)</span>
            <input
              id="mg-at"
              type="datetime-local"
              className={DATETIME}
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              required={value === 'scheduled'}
              aria-invalid={errors.at ? true : undefined}
              aria-describedby={errors.at ? 'mg-at-error' : undefined}
            />
            {errors.at ? (
              <span id="mg-at-error" className="text-small text-danger">
                {errors.at}
              </span>
            ) : null}
          </label>
        ) : null}
        <TextField id="mg-note" label="Note for the audit log (optional)" value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Save meet and greet
          </Button>
        </div>
      </form>
    </Card>
  )
}

/** Marks the home access test passed (or not). Audited. */
export function AccessTestControl({ householdId, passed }: { householdId: string; passed: boolean }) {
  const [value, setValue] = useState(passed)
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Card as="section" aria-labelledby="access-heading" className="flex flex-col gap-md">
      <h2 id="access-heading" className="text-heading">
        Home access test
      </h2>
      <p className="text-small text-secondary">Tick once a walker has opened the home with the instructions on file.</p>
      <form
        className="flex flex-col gap-md"
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await setAccessTestPassed(householdId, value, note)
            if (r.ok) setNote('')
            toast.show(r.ok ? (value ? 'Access test marked passed' : 'Access test cleared') : r.message, r.ok ? 'success' : 'error')
          })
        }}
      >
        <Checkbox id="access-passed" label="Access test passed" checked={value} onChange={(e) => setValue(e.target.checked)} />
        <TextField id="access-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Save access test
          </Button>
        </div>
      </form>
    </Card>
  )
}

/** Internal notes on the household. Never shown to the owner. */
export function HouseholdNotes({ householdId, notes }: { householdId: string; notes: string }) {
  const [value, setValue] = useState(notes)
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Card as="section" aria-labelledby="notes-heading" className="flex flex-col gap-md">
      <h2 id="notes-heading" className="text-heading">
        Internal notes
      </h2>
      <form
        className="flex flex-col gap-md"
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await saveHouseholdNotes(householdId, value)
            setError(r.ok ? undefined : (r.fields?.notes ?? r.message))
            if (r.ok) toast.show('Notes saved', 'success')
          })
        }}
      >
        <TextArea id="household-notes" label="Notes" help="Admins only. The owner never sees these." rows={5} value={value} onChange={(e) => setValue(e.target.value)} error={error} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Save notes
          </Button>
        </div>
      </form>
    </Card>
  )
}
