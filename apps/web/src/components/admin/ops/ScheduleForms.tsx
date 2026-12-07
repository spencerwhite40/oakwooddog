'use client'

import { useState, useTransition } from 'react'
import { formatCents, payFor } from '@opc/core'
import { Button, Checkbox, Select, TextField, useToast } from '@opc/ui'
import { boostPay, sendOffer } from '@/server/adminScheduleActions'
import { dollarsToCents } from '@/server/adminTypes'

type ShiftFacts = { id: string; walkerMinutes: number; priceCents: number; payCents: number; rateCentsPerHr: number; bandMax: number; takeFloor: number }

function preview(rateText: string, s: ShiftFacts) {
  const rate = dollarsToCents(rateText)
  if (rate == null || rate <= 0) return null
  const pay = payFor(rate, s.walkerMinutes)
  const takePerHr = Math.round(((s.priceCents - pay) * 60) / s.walkerMinutes)
  return { rate, pay, takePerHr, aboveBand: rate > s.bandMax, lowTake: takePerHr < s.takeFloor, notABoost: pay <= s.payCents }
}

function PreviewLine({ p }: { p: ReturnType<typeof preview> }) {
  if (!p) return null
  return (
    <div className="flex flex-col gap-xs rounded-control bg-page p-sm text-small" aria-live="polite">
      <span>
        Pay becomes <strong>{formatCents(p.pay)}</strong>. Take per hour after the change: <strong className={p.lowTake ? 'text-danger' : undefined}>{formatCents(p.takePerHr)}</strong>.
      </span>
      {p.notABoost ? <span className="text-danger">That does not pay more than the walk pays now.</span> : null}
      {p.aboveBand ? <span>This is above the usual pay band, so it is saved as an override with your reason.</span> : null}
      {p.lowTake ? <span className="text-danger">This leaves less than the take floor per hour.</span> : null}
    </div>
  )
}

/** P-22 Boost pay: new rate, required reason, the take per hour after the change, and a confirm for a low take. */
export function BoostPayForm({ shift }: { shift: ShiftFacts }) {
  const [rate, setRate] = useState('')
  const [reason, setReason] = useState('')
  const [confirmLow, setConfirmLow] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  const p = preview(rate, shift)
  return (
    <form
      className="flex flex-col gap-sm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await boostPay({ shiftId: shift.id, rate, reason, confirmLowTake: confirmLow })
          if (r.ok) {
            setErrors({})
            setRate('')
            setReason('')
            setConfirmLow(false)
            const n = r.data?.notified ?? 0
            toast.show(`Pay is now ${formatCents(r.data?.payCents ?? 0)}.${n ? ` ${n} walker${n === 1 ? '' : 's'} who saved this walk ${n === 1 ? 'was' : 'were'} told.` : ''}`, 'success')
          } else setErrors(r.fields ?? { form: r.message })
        })
      }}
    >
      <h3 className="font-sans text-label uppercase text-secondary">Boost pay</h3>
      <p className="text-small text-secondary">Now {formatCents(shift.rateCentsPerHr)} an hour, {formatCents(shift.payCents)} for this walk.</p>
      <TextField id={`boost-rate-${shift.id}`} label="New hourly rate in dollars" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} error={errors.rate} />
      <TextField id={`boost-reason-${shift.id}`} label="Reason" help="Kept in the pay history." value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
      <PreviewLine p={p} />
      {p?.lowTake ? (
        <Checkbox id={`boost-low-${shift.id}`} label="I understand the take is below the floor" checked={confirmLow} onChange={(e) => setConfirmLow(e.target.checked)} error={errors.confirmLowTake} />
      ) : null}
      {errors.form ? <p className="text-small text-danger">{errors.form}</p> : null}
      <div>
        <Button type="submit" loading={pending}>
          Apply boost
        </Button>
      </div>
    </form>
  )
}

type Candidate = { walkerId: string; name: string; distanceMiles: number; completedWalks: number; avgStars: number | null; activeStrikes: number; claimedThatDay: number }

/** P-23 Send offer: only eligible walkers, with distance and a short scorecard. The walker accepts or declines. */
export function SendOfferForm({ shift, candidates, ineligible }: { shift: ShiftFacts; candidates: Candidate[]; ineligible: number }) {
  const [walkerId, setWalkerId] = useState('')
  const [reason, setReason] = useState('')
  const [expires, setExpires] = useState('120')
  const [withBoost, setWithBoost] = useState(false)
  const [boostRate, setBoostRate] = useState('')
  const [boostReason, setBoostReason] = useState('')
  const [confirmLow, setConfirmLow] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  const p = withBoost ? preview(boostRate, shift) : null
  const picked = candidates.find((c) => c.walkerId === walkerId)

  if (!candidates.length) {
    return (
      <div className="flex flex-col gap-xs">
        <h3 className="font-sans text-label uppercase text-secondary">Send an offer</h3>
        <p className="text-small text-secondary">
          No walker can take this walk right now{ineligible ? ` (${ineligible} checked and not eligible)` : ''}. Boosting the pay may help.
        </p>
      </div>
    )
  }

  return (
    <form
      className="flex flex-col gap-sm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await sendOffer({
            shiftId: shift.id,
            walkerId,
            reason,
            expiresMinutes: Number(expires),
            boostRate: withBoost ? boostRate : undefined,
            boostReason: withBoost ? boostReason : undefined,
            confirmLowTake: confirmLow,
          })
          if (r.ok) {
            setErrors({})
            setReason('')
            setWalkerId('')
            setWithBoost(false)
            toast.show(`Offer sent to ${picked?.name ?? 'the walker'}. They can accept or decline in the walker app.`, 'success')
          } else setErrors(r.fields ?? { form: r.message })
        })
      }}
    >
      <h3 className="font-sans text-label uppercase text-secondary">Send an offer</h3>
      <p className="text-small text-secondary">
        Only walkers who can take this walk are listed{ineligible ? `; ${ineligible} more were checked and are not eligible` : ''}. The walker decides; an offer never assigns the walk.
      </p>
      <Select
        id={`offer-walker-${shift.id}`}
        label="Walker"
        placeholder="Pick a walker"
        value={walkerId}
        onChange={(e) => setWalkerId(e.target.value)}
        error={errors.walkerId}
        options={candidates.map((c) => ({
          value: c.walkerId,
          label: `${c.name}, ${c.distanceMiles.toFixed(1)} mi, ${c.completedWalks} walks${c.avgStars != null ? `, ${c.avgStars.toFixed(1)} stars` : ''}${c.activeStrikes ? `, ${c.activeStrikes} strike${c.activeStrikes === 1 ? '' : 's'}` : ''}`,
        }))}
      />
      {picked ? (
        <p className="text-small text-secondary">
          {picked.name} has {picked.claimedThatDay} other walk{picked.claimedThatDay === 1 ? '' : 's'} that day.
        </p>
      ) : null}
      <TextField id={`offer-reason-${shift.id}`} label="Reason" help="For the audit log, for example: unclaimed close to the start." value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
      <Select
        id={`offer-expiry-${shift.id}`}
        label="Offer expires after"
        value={expires}
        onChange={(e) => setExpires(e.target.value)}
        error={errors.expiresMinutes}
        options={[
          { value: '30', label: '30 minutes' },
          { value: '60', label: '1 hour' },
          { value: '120', label: '2 hours' },
          { value: '240', label: '4 hours' },
          { value: '720', label: '12 hours' },
        ]}
        help="It also ends when the walk starts."
      />
      <Checkbox id={`offer-boost-${shift.id}`} label="Boost the pay with this offer" checked={withBoost} onChange={(e) => setWithBoost(e.target.checked)} />
      {withBoost ? (
        <>
          <TextField id={`offer-rate-${shift.id}`} label="New hourly rate in dollars" inputMode="decimal" value={boostRate} onChange={(e) => setBoostRate(e.target.value)} error={errors.boostRate ?? errors.rate} />
          <TextField id={`offer-boost-reason-${shift.id}`} label="Reason for the boost" value={boostReason} onChange={(e) => setBoostReason(e.target.value)} error={errors.boostReason} />
          <PreviewLine p={p} />
          {p?.lowTake ? (
            <Checkbox id={`offer-low-${shift.id}`} label="I understand the take is below the floor" checked={confirmLow} onChange={(e) => setConfirmLow(e.target.checked)} error={errors.confirmLowTake} />
          ) : null}
        </>
      ) : null}
      {errors.form ? <p className="text-small text-danger">{errors.form}</p> : null}
      <div>
        <Button type="submit" loading={pending}>
          Send offer
        </Button>
      </div>
    </form>
  )
}
