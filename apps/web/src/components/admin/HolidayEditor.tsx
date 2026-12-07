'use client'

import { useState, useTransition } from 'react'
import { Button, Card, TextField, useToast } from '@opc/ui'
import { removeHoliday, saveHoliday } from '@/server/adminPricing'

export type HolidayView = { date: string; name: string; label: string }

/** Holidays add the holiday surcharge to any visit that day (D-18). Saves and removals are audited. */
export function HolidayEditor({ holidays }: { holidays: HolidayView[] }) {
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()

  return (
    <Card as="section" aria-labelledby="holidays" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="holidays" className="text-heading">
          Holidays
        </h2>
        <p className="text-small text-secondary">Visits on these days carry the holiday surcharge.</p>
      </div>
      {holidays.length === 0 ? <p className="text-body text-secondary">No holidays set.</p> : null}
      <ul className="flex flex-col">
        {holidays.map((h) => (
          <li key={h.date} className="flex min-h-tap items-center gap-md border-b border-default last:border-b-0">
            <span className="flex-1 text-body">
              <span className="font-bold">{h.label}</span> {h.name}
            </span>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await removeHoliday(h.date)
                  toast.show(r.ok ? `${h.name} removed` : r.message, r.ok ? 'success' : 'error')
                })
              }
            >
              Remove<span className="sr-only"> {h.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-col gap-md md:flex-row md:items-end"
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await saveHoliday(date, name)
            if (r.ok) {
              setErrors({})
              setDate('')
              setName('')
              toast.show('Holiday saved', 'success')
            } else setErrors(r.fields ?? { name: r.message })
          })
        }}
      >
        <TextField id="holiday-date" type="date" label="Date" required value={date} onChange={(e) => setDate(e.target.value)} error={errors.date} />
        <TextField id="holiday-name" label="Name" required value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            Add holiday
          </Button>
        </div>
      </form>
    </Card>
  )
}
