'use client'

import { useState, useTransition } from 'react'
import { formatCents } from '@opc/core'
import { Button, Card, Dialog, TextArea, TextField, useToast } from '@opc/ui'
import {
  declareWeatherHold,
  liftWeatherHold,
  previewWeatherHold,
} from '@/server/adminWeatherActions'
import type { HoldPreview } from '@/server/weatherHolds'
import { DateTimeLocal } from './DateTimeLocal'

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

/** D-04 create a hold: range and area, then a preview of the walks and the notices, then confirm. */
export function WeatherHoldForm({ solo = false }: { solo?: boolean }) {
  const [v, setV] = useState({ starts: '', ends: '', zips: '', reason: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<HoldPreview | null>(null)
  const [pending, start] = useTransition()
  const toast = useToast()
  const set = (k: keyof typeof v) => (x: string) => {
    setV((o) => ({ ...o, [k]: x }))
    setPreview(null)
  }

  return (
    <Card as="section" aria-labelledby="hold-form" className="flex flex-col gap-md">
      <h2 id="hold-form" className="text-heading">
        Declare a weather hold
      </h2>
      <p className="text-small text-secondary">
        {solo
          ? 'Every walk that starts in the range is cancelled and taken off your schedule. Owners get the full price back as credit, are told it is for the weather, and can choose a refund or a new time within 24 hours.'
          : 'Every open or claimed walk that starts in the range is cancelled. Owners get the full price back as credit and can choose a refund or a new time within 24 hours. Walkers keep their record clean.'}
      </p>
      <form
        className="flex flex-col gap-md"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await previewWeatherHold(v)
            if (r.ok) {
              setErrors({})
              setPreview(r.data ?? null)
            } else setErrors(r.fields ?? { form: r.message })
          })
        }}
      >
        <div className="grid grid-cols-1 gap-md md:grid-cols-2">
          <DateTimeLocal
            id="hold-starts"
            label="Starts (Oakwood time)"
            value={v.starts}
            onChange={set('starts')}
            error={errors.starts}
          />
          <DateTimeLocal
            id="hold-ends"
            label="Ends (Oakwood time)"
            value={v.ends}
            onChange={set('ends')}
            error={errors.ends}
            help="Up to 7 days."
          />
        </div>
        <TextField
          id="hold-zips"
          label="ZIP codes"
          help="Leave blank for the whole area, or list ZIP codes like 45409, 45419."
          value={v.zips}
          onChange={(e) => set('zips')(e.target.value)}
          error={errors.zips}
        />
        <TextField
          id="hold-reason"
          label="Reason"
          help={
            solo
              ? 'For your records, for example the weather alert. Kept in the audit log.'
              : 'Shown to admins and kept in the audit log, for example the weather alert.'
          }
          value={v.reason}
          onChange={(e) => set('reason')(e.target.value)}
          error={errors.reason}
        />
        {errors.form ? <p className="text-small text-danger">{errors.form}</p> : null}
        <div>
          <Button type="submit" variant="secondary" loading={pending && !preview}>
            Preview the hold
          </Button>
        </div>
      </form>
      {preview ? (
        <section
          aria-labelledby="hold-preview"
          className="flex flex-col gap-sm rounded-control bg-page p-md"
          aria-live="polite"
        >
          <h3 id="hold-preview" className="font-sans text-label uppercase text-secondary">
            This cancels {preview.walks.length} walk{preview.walks.length === 1 ? '' : 's'} for{' '}
            {preview.owners} owner{preview.owners === 1 ? '' : 's'}
            {solo ? '' : ` and ${preview.walkers} walker${preview.walkers === 1 ? '' : 's'}`}, with{' '}
            {formatCents(preview.creditCents)} credited.
          </h3>
          {preview.walks.length ? (
            <ul className="flex flex-col gap-xs text-small">
              {preview.walks.slice(0, 50).map((w) => (
                <li key={w.shiftId}>
                  {when(w.start)}: {w.service} for {w.dogs}, {w.owner ?? 'owner'}
                  {w.zip ? ` (${w.zip})` : ''}.
                  {solo ? '' : w.walker ? ` Walker ${w.walker}.` : ' No walker yet.'}
                </li>
              ))}
              {preview.walks.length > 50 ? (
                <li className="text-secondary">And {preview.walks.length - 50} more.</li>
              ) : null}
            </ul>
          ) : (
            <p className="text-small">
              No walks are booked in this range yet. Any booked while the hold is on are cancelled
              the same way.
            </p>
          )}
          <p className="text-small">
            <span className="font-bold">Owners are told:</span> {preview.ownerText}
          </p>
          {solo ? null : (
            <p className="text-small">
              <span className="font-bold">Walkers are told:</span> {preview.walkerText}
            </p>
          )}
          <div>
            <Button
              loading={pending}
              onClick={() =>
                start(async () => {
                  const r = await declareWeatherHold(v)
                  if (r.ok) {
                    toast.show(
                      `Hold declared. ${r.data?.cancelled ?? 0} walks cancelled and ${formatCents(r.data?.creditedCents ?? 0)} credited.`,
                      'success',
                    )
                    setV({ starts: '', ends: '', zips: '', reason: '' })
                    setPreview(null)
                    setErrors({})
                  } else setErrors(r.fields ?? { form: r.message })
                })
              }
            >
              Declare the hold
            </Button>
          </div>
        </section>
      ) : null}
    </Card>
  )
}

/** Lift a hold early, with a reason. Walks already cancelled stay cancelled. */
export function LiftHoldButton({ holdId }: { holdId: string }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Lift early
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Lift this hold"
        description="New walks in the range will no longer be cancelled. Walks already cancelled stay cancelled, and owners keep their choice."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              onClick={() =>
                start(async () => {
                  const r = await liftWeatherHold({ holdId, reason })
                  if (r.ok) {
                    toast.show('Hold lifted', 'success')
                    setOpen(false)
                  } else setError(r.fields?.reason ?? r.message)
                })
              }
            >
              Lift the hold
            </Button>
          </>
        }
      >
        <TextArea
          id={`lift-reason-${holdId}`}
          label="Reason"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          error={error}
        />
      </Dialog>
    </>
  )
}
