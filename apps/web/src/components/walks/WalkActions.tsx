'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Banner, Button, DatePicker, Modal, PriceLine, RadioGroup, Receipt, Skeleton, cx, focusRing, useToast } from '@opc/ui'
import { cancelWalkAction, rescheduleQuoteAction, rescheduleTimesAction, rescheduleWalkAction } from '@/app/app/walks/actions'
import type { CancelPreview, RescheduleQuote } from '@/server/walkChanges'
import type { Slot } from '@/server/booking'

/**
 * P-02 Cancel walk and P-03 Reschedule walk, opened from a walk card (O-06) or the walk report (O-05).
 * Every amount comes from the server and is checked again when the owner confirms.
 */

export type WalkSummary = { shiftId: string; label: string; dogNames: string; walkerAssigned: boolean }

const TIER_LABEL: Record<CancelPreview['band'], string> = {
  free: 'Free cancellation',
  late: 'Less than 24 hours before',
  very_late: 'Less than 12 hours before',
  owner_no_show: 'Not home at the door',
  never_charged: 'No charge',
}

export function CancelDialog({ walk, preview: initial, open, onClose }: { walk: WalkSummary; preview: CancelPreview; open: boolean; onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const [preview, setPreview] = useState(initial)
  const [choice, setChoice] = useState<'credit' | 'card'>('credit')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => setPreview(initial), [initial])
  const cardOk = preview.cardAvailableCents > 0

  async function confirm() {
    setSaving(true)
    setError(null)
    const r = await cancelWalkAction({ shiftId: walk.shiftId, choice: cardOk ? choice : 'credit', expectedFeeCents: preview.feeCents })
    setSaving(false)
    if (!r.ok) {
      if (r.preview) setPreview(r.preview)
      return setError(r.message)
    }
    const back = r.toCreditCents + r.toCardCents
    const words =
      back === 0
        ? 'Your walk is cancelled.'
        : r.toCardCents > 0
          ? `Your walk is cancelled. ${formatCents(r.toCardCents)} goes back to your card${r.toCreditCents ? ` and ${formatCents(r.toCreditCents)} to your credit` : ''}.`
          : `Your walk is cancelled. ${formatCents(r.toCreditCents)} is now in your credit.`
    toast.show(r.refundFailed ? `${words} The card refund did not go through, so it is credit instead.` : words, 'success')
    onClose()
    router.refresh()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cancel this walk?"
      description={`${walk.dogNames}, ${walk.label}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep walk
          </Button>
          <Button variant="danger" onClick={confirm} loading={saving}>
            Cancel walk
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-md">
        {error ? <Banner tone="error">{error}</Banner> : null}
        <p className="text-body">
          <span className="font-bold">{preview.band === 'never_charged' ? TIER_LABEL[preview.band] : preview.tierWords}.</span>
        </p>
        <Receipt label="What happens to your money">
          <PriceLine label="Walk price" cents={preview.priceCents} />
          <PriceLine label={preview.feeCents ? `Cancellation fee (${preview.pct}%)` : 'Cancellation fee'} cents={preview.feeCents} />
          <PriceLine label="Comes back to you" cents={preview.remainderCents} variant="total" />
        </Receipt>
        {preview.remainderCents > 0 ? (
          <RadioGroup
            legend="How should we return it?"
            name={`return-${walk.shiftId}`}
            value={cardOk ? choice : 'credit'}
            onChange={(v) => setChoice(v as 'credit' | 'card')}
            options={[
              { value: 'credit', label: 'Keep it as credit', help: 'It applies to your next walk. This is the default.' },
              {
                value: 'card',
                label: 'Refund to my card',
                disabled: !cardOk,
                help: cardOk
                  ? preview.cardAvailableCents < preview.remainderCents
                    ? `${formatCents(preview.cardAvailableCents)} goes to your card. The part you paid with credit comes back as credit.`
                    : 'Refunds take 5 to 10 days to show on your statement.'
                  : 'This walk was paid with credit, so it comes back as credit.',
              },
            ]}
          />
        ) : null}
        {preview.walkerAssigned ? <p className="text-small text-secondary">We will let your walker know.</p> : null}
      </div>
    </Modal>
  )
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

export function RescheduleDialog({ walk, defaultDate, open, onClose }: { walk: WalkSummary; defaultDate: string; open: boolean; onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const [date, setDate] = useState(defaultDate)
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [freeUntil, setFreeUntil] = useState<string | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [quote, setQuote] = useState<RescheduleQuote | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    let live = true
    setSlots(null)
    setPick(null)
    setQuote(null)
    setError(null)
    rescheduleTimesAction({ shiftId: walk.shiftId, date }).then((r) => {
      if (!live) return
      if (!r.ok) return setError(r.message)
      setSlots(r.data.slots.filter((s) => s.available))
      setFreeUntil(r.data.freeUntil)
      setNote(r.data.message)
    })
    return () => {
      live = false
    }
  }, [open, date, walk.shiftId])

  useEffect(() => {
    if (!pick) return
    let live = true
    setQuote(null)
    rescheduleQuoteAction({ shiftId: walk.shiftId, start: pick }).then((r) => {
      if (!live) return
      if (!r.ok) return setError(r.message)
      setQuote(r.data)
    })
    return () => {
      live = false
    }
  }, [pick, walk.shiftId])

  async function confirm() {
    if (!quote) return
    setSaving(true)
    setError(null)
    const r = await rescheduleWalkAction({ shiftId: walk.shiftId, start: quote.start, expectedDifferenceCents: quote.differenceCents })
    setSaving(false)
    if (!r.ok) {
      if (r.quote) setQuote(r.quote)
      return setError(r.message)
    }
    toast.show(`Your walk is now ${quote.label}.${r.creditCents ? ` ${formatCents(r.creditCents)} went to your credit.` : ''}`, 'success')
    onClose()
    router.refresh()
  }

  const t = today()
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pick a new time"
      description={`${walk.dogNames}, now ${walk.label}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" onClick={confirm} loading={saving} disabled={!quote}>
            Confirm new time
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-md">
        {error ? <Banner tone="error">{error}</Banner> : null}
        {freeUntil == null && slots ? (
          <Banner tone="warning" title="This walk is less than 24 hours away">
            Moving it now has the same fee as cancelling. You will see the amount before you confirm.
          </Banner>
        ) : null}
        <DatePicker label="Day" value={date} onChange={(v) => v && setDate(v)} min={t} max={plusDays(t, 60)} />
        {note ? <p className="text-body">{note}</p> : null}
        <fieldset className="flex flex-col gap-sm">
          <legend className="text-label uppercase">Open times</legend>
          {slots == null ? (
            <Skeleton className="h-tap w-full" />
          ) : slots.length === 0 ? (
            <p className="text-body text-secondary">No walker is free that day. Try another day.</p>
          ) : (
            <div className="flex flex-wrap gap-sm">
              {slots.map((s) => (
                <button
                  key={s.start}
                  type="button"
                  aria-pressed={pick === s.start}
                  onClick={() => setPick(s.start)}
                  className={cx('min-h-tap rounded-control border px-md text-body', pick === s.start ? 'border-primary bg-accent-tint font-bold' : 'border-control bg-surface', focusRing)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </fieldset>
        {quote ? (
          <Receipt label="Price for the new time">
            <PriceLine label="Current price" cents={quote.oldPriceCents} />
            {quote.newPriceCents !== quote.oldPriceCents ? <PriceLine label="New price" cents={quote.newPriceCents} /> : null}
            {quote.feeCents ? <PriceLine label="Change fee (inside 24 hours)" cents={quote.feeCents} /> : null}
            <PriceLine
              label={quote.differenceCents > 0 ? 'You pay now' : quote.differenceCents < 0 ? 'Back to your credit' : 'Nothing to pay'}
              cents={Math.abs(quote.differenceCents)}
              variant="total"
              alwaysCents
            />
          </Receipt>
        ) : null}
        {walk.walkerAssigned ? <p className="text-small text-secondary">Your walker is released from the old time with no penalty, and we find a walker for the new one.</p> : null}
      </div>
    </Modal>
  )
}

/** The two buttons on a card or the report. */
export function WalkActions({ walk, preview, defaultDate, size = 'md' }: { walk: WalkSummary; preview: CancelPreview | null; defaultDate: string; size?: 'md' | 'sm' }) {
  const [mode, setMode] = useState<'cancel' | 'move' | null>(null)
  if (!preview) return null
  return (
    <div className={cx('grid grid-cols-1 gap-sm sm:flex sm:flex-wrap', size === 'sm' && 'text-small')}>
      <Button variant="secondary" onClick={() => setMode('move')}>
        Reschedule
      </Button>
      <Button variant="ghost" onClick={() => setMode('cancel')}>
        Cancel walk{preview.feeCents ? ` (${formatCents(preview.feeCents)} fee)` : ''}
      </Button>
      {mode === 'cancel' ? <CancelDialog walk={walk} preview={preview} open onClose={() => setMode(null)} /> : null}
      {mode === 'move' ? <RescheduleDialog walk={walk} defaultDate={defaultDate} open onClose={() => setMode(null)} /> : null}
    </div>
  )
}
