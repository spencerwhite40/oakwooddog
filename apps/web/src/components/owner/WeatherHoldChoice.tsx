'use client'

import { useState, useTransition } from 'react'
import { formatCents } from '@opc/core'
import { Button, Card, RadioGroup, buttonClasses, useToast } from '@opc/ui'
import { chooseWeatherOption } from '@/server/weatherChoiceActions'

type Time = { start: string; label: string }

/**
 * O-18 / P-19: keep the credit, take a refund to the card, or move the walk to a new time. Nothing here
 * charges the card: a new time is paid from the credit the hold gave.
 */
export function WeatherHoldChoice({ shiftId, priceCents, refundableCents, times }: { shiftId: string; priceCents: number; refundableCents: number; times: Time[] }) {
  const [choice, setChoice] = useState<'credit' | 'refund' | 'reschedule'>('credit')
  const [start, setStart] = useState(times[0]?.start ?? '')
  const [offered, setOffered] = useState<Time[]>(times)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState<string | null>(null)
  const [pending, run] = useTransition()
  const toast = useToast()

  if (done) {
    return (
      <Card className="flex flex-col gap-sm" role="status">
        <p className="text-body">{done}</p>
        <a href="/app" className={buttonClasses('secondary')}>
          Back to your walks
        </a>
      </Card>
    )
  }

  const options = [
    { value: 'credit', label: `Keep ${formatCents(priceCents)} as credit`, help: 'It comes off your next walk on its own. This is what happens if you do nothing.' },
    refundableCents > 0
      ? { value: 'refund', label: `Refund ${formatCents(refundableCents)} to my card`, help: 'Banks usually show it in 5 to 10 days.' }
      : { value: 'refund', label: 'Refund to my card', help: 'This walk was paid with credit, so there is nothing to send back to a card.', disabled: true },
    offered.length
      ? { value: 'reschedule', label: 'Move the walk to a new time', help: 'Same walk and price, paid from the credit. Your card is not charged.' }
      : { value: 'reschedule', label: 'Move the walk to a new time', help: 'No times are open just after the hold. Keep the credit and book when it suits you.', disabled: true },
  ]

  return (
    <form
      className="flex flex-col gap-md"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          const r = await chooseWeatherOption(choice === 'reschedule' ? { shiftId, choice, start } : { shiftId, choice })
          if (r.ok) {
            setError(undefined)
            const msg =
              r.choice === 'refund'
                ? `Done. ${formatCents(r.refundCents)} is on its way back to your card.`
                : r.choice === 'reschedule'
                  ? `Done. Your walk is moved to ${offered.find((t) => t.start === start)?.label ?? 'the new time'}.`
                  : 'Done. The credit stays on your account.'
            setDone(msg)
            toast.show(msg, 'success')
          } else {
            setError(r.message)
            if (r.times?.length) {
              const next = r.times.map((s) => ({ start: s, label: new Date(s).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }))
              setOffered(next)
              setStart(next[0]!.start)
            }
          }
        })
      }}
    >
      <RadioGroup legend="What would you like to do?" name="hold-choice" options={options} value={choice} onChange={(v) => setChoice(v as typeof choice)} />
      {choice === 'reschedule' && offered.length ? (
        <RadioGroup legend="Pick a new time" name="hold-time" options={offered.map((t) => ({ value: t.start, label: t.label }))} value={start} onChange={setStart} />
      ) : null}
      {error ? (
        <p className="text-small text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          Confirm choice
        </Button>
      </div>
    </form>
  )
}
