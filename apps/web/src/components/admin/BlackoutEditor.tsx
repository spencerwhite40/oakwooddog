'use client'

import { useState, useTransition } from 'react'
import { Button, Card, TextField, useToast } from '@opc/ui'
import { removeBlackout, saveBlackout } from '@/server/adminCalendar'

export type BlackoutView = { date: string; reason: string; label: string }

/** D-14 blackout dates: no times are offered and checkout refuses them. Saves and removals are audited. */
export function BlackoutEditor({ blackouts }: { blackouts: BlackoutView[] }) {
  const [date, setDate] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()

  return (
    <Card as="section" aria-labelledby="blackouts" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="blackouts" className="text-heading">
          Closed days
        </h2>
        <p className="text-small text-secondary">Owners cannot book a walk on these days. Walks already booked stay on the schedule for you to move or cancel.</p>
      </div>
      {blackouts.length === 0 ? <p className="text-body text-secondary">No closed days set.</p> : null}
      <ul className="flex flex-col">
        {blackouts.map((b) => (
          <li key={b.date} className="flex min-h-tap items-center gap-md border-b border-default last:border-b-0">
            <span className="flex-1 text-body">
              <span className="font-bold">{b.label}</span> {b.reason}
            </span>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await removeBlackout(b.date)
                  toast.show(r.ok ? `${b.label} is open again` : r.message, r.ok ? 'success' : 'error')
                })
              }
            >
              Reopen<span className="sr-only"> {b.label}</span>
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-col gap-md md:flex-row md:items-end"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await saveBlackout({ date, reason })
            if (r.ok) {
              setErrors({})
              setDate('')
              setReason('')
              const n = r.data?.bookedWalks ?? 0
              toast.show(n ? `Day closed. ${n} walk${n === 1 ? ' is' : 's are'} already booked that day.` : 'Day closed', 'success')
            } else setErrors(r.fields ?? { reason: r.message })
          })
        }}
      >
        <TextField id="blackout-date" type="date" label="Date" required value={date} onChange={(e) => setDate(e.target.value)} error={errors.date} />
        <TextField id="blackout-reason" label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Close this day
          </Button>
        </div>
      </form>
    </Card>
  )
}
