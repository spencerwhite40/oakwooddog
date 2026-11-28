'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { formatCents } from '@opc/core'
import {
  Banner,
  Button,
  Card,
  Checkbox,
  DatePicker,
  PriceLine,
  RadioGroup,
  Receipt,
  Select,
  Stepper,
  Switch,
  TextArea,
  TextField,
  TimePicker,
  cx,
  focusRing,
  type TimeSlot,
} from '@opc/ui'
import type { Slot } from '@/server/booking'
import type { PlanPreview } from '@/server/plans'
import { bookAction, planPreviewAction, quoteAction, startPlanAction, timesAction } from '@/app/app/book/actions'
import { AddCardDialog } from '@/components/billing/PaymentMethods'
import { checkoutLines, type QuoteLine } from './quoteLines'

export type BookDog = { id: string; name: string; ready: boolean; missing: string[] }
export type BookService = { code: 'walk30' | 'walk60' | 'checkin15'; name: string; oneOffCents: number; planCents: number }
export type BookCard = { id: string; label: string; isDefault: boolean }

export type BookFlowProps = {
  dogs: BookDog[]
  services: BookService[]
  today: string
  maxDate: string
  planMaxDate: string
  cards: BookCard[]
  creditCents: number
  sameDayCents: number
  publishableKey: string | null
  startRecurring: boolean
  hasLivePlan: boolean
  /** Rebook from a walk report (O-05): the same service and dogs, still ready ones only. */
  initialService?: BookService['code']
  initialDogIds?: string[]
}

const STEPS = [{ label: 'Dog and service' }, { label: 'Day and time' }, { label: 'Notes for the walker' }, { label: 'Review' }, { label: 'Pay' }]
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const PLAN_DAYS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: DAYS[d]! }))
const TIMES = Array.from({ length: 27 }, (_, i) => {
  const m = 7 * 60 + i * 30
  const h = Math.floor(m / 60)
  const value = `${String(h).padStart(2, '0')}:${m % 60 ? '30' : '00'}`
  return { value, label: `${((h + 11) % 12) + 1}:${m % 60 ? '30' : '00'} ${h < 12 ? 'AM' : 'PM'}` }
})
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
const longDay = (d: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`))
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

type PlanRow = { weekday: string; time: string }
type Quoted = { lines: QuoteLine[]; total: number; promotion: { code: string } | null; promotionError: string | null }
type Failure = { code: string; message: string; nearby?: string[]; conflicts?: { start: string; nearby: string[] }[] }

/** O-02 Book a walk: five steps, a running total (G-03), the booking guard's times (G-10), and pay (P-05, P-06, P-29). */
export function BookFlow(p: BookFlowProps) {
  const router = useRouter()
  const readyDogs = p.dogs.filter((d) => d.ready)
  const [step, setStep] = useState(0)
  const [service, setService] = useState<BookService['code']>(p.initialService ?? 'walk30')
  const rebookDogs = (p.initialDogIds ?? []).filter((id) => readyDogs.some((d) => d.id === id))
  const [dogIds, setDogIds] = useState<string[]>(rebookDogs.length ? rebookDogs : readyDogs.length === 1 ? [readyDogs[0]!.id] : [])
  const [recurring, setRecurring] = useState(p.startRecurring && !p.hasLivePlan)
  const [date, setDate] = useState(p.today)
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [plan, setPlan] = useState<PlanRow[]>([
    { weekday: '1', time: '09:00' },
    { weekday: '3', time: '09:00' },
  ])
  const [planStart, setPlanStart] = useState(p.today)
  const [note, setNote] = useState('')
  const [promoInput, setPromoInput] = useState('')
  const [promo, setPromo] = useState('')
  const [useCredit, setUseCredit] = useState(true)
  const [quoted, setQuoted] = useState<Quoted | null>(null)
  const [preview, setPreview] = useState<PlanPreview | null>(null)
  const [reviewLoading, setReviewLoading] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [cards, setCards] = useState(p.cards)
  const [adding, setAdding] = useState(false)
  const [paying, setPaying] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [stepError, setStepError] = useState<string | null>(null)

  const svc = p.services.find((s) => s.code === service)!
  const card = cards.find((c) => c.isDefault) ?? cards[0] ?? null

  // G-10: the times the booking guard allows, for the chosen day, service and dogs.
  useEffect(() => {
    if (recurring || step !== 1 || dogIds.length === 0) return
    let live = true
    setSlotsLoading(true)
    setSlotsError(null)
    timesAction({ service, dogIds, date }).then((r) => {
      if (!live) return
      setSlotsLoading(false)
      if (!r.ok) {
        setSlots([])
        return setSlotsError(r.message)
      }
      setSlots(r.data.slots)
      if (r.data.blocked) setSlotsError(r.data.blocked)
    })
    return () => {
      live = false
    }
  }, [recurring, step, service, dogIds, date])

  // Review: the quote for a one-off visit, or the plan preview with its first partial week.
  const reviewing = step >= 3
  useEffect(() => {
    if (!reviewing) return
    let live = true
    setReviewLoading(true)
    setReviewError(null)
    if (recurring) {
      planPreviewAction({ visits: planVisits(), startDate: planStart, useCredit }).then((r) => {
        if (!live) return
        setReviewLoading(false)
        if (!r.ok) return setReviewError(r.message)
        setPreview(r.data)
      })
    } else if (start) {
      quoteAction({ service, dogIds, start, promotionCode: promo || undefined }).then((r) => {
        if (!live) return
        setReviewLoading(false)
        if (!r.ok) return setReviewError(r.message)
        setQuoted({ lines: r.data.lines, total: r.data.quote.customerPriceCents, promotion: r.data.promotion, promotionError: r.data.promotionError })
      })
    }
    return () => {
      live = false
    }
  }, [reviewing, recurring, start, promo, service, dogIds, planStart, plan, useCredit])

  function planVisits() {
    return plan.map((r) => ({ service, weekday: Number(r.weekday), startLocalTime: r.time, dogIds }))
  }

  const total = recurring ? (preview?.firstWeek.totalCents ?? null) : (quoted?.total ?? null)
  const credit = useCredit && total != null ? Math.min(p.creditCents, total) : 0
  const runningTotal = total ?? (recurring ? null : svc.oneOffCents)
  const chosenSlot = slots.find((s) => s.start === start) ?? null

  function next() {
    setStepError(null)
    if (step === 0 && dogIds.length === 0) return setStepError('Choose a dog for this visit.')
    if (step === 1 && !recurring && !start) return setStepError('Choose a start time.')
    if (step === 1 && recurring) {
      if (plan.length < 2) return setStepError('A plan needs 2 or more visits a week.')
      const keys = new Set(plan.map((r) => `${r.weekday}-${r.time}`))
      if (keys.size !== plan.length) return setStepError('Two visits share the same day and time.')
    }
    if (step === 3 && (reviewError || (recurring && preview?.conflicts.length) || (!recurring && quoted?.promotionError))) return
    setStep((s) => Math.min(4, s + 1))
  }

  async function pay() {
    setPaying(true)
    setFailure(null)
    try {
      if (recurring) {
        const r = await startPlanAction({ visits: planVisits(), startDate: planStart, useCredit })
        if (r.ok) return router.push(`/app/book/done?plan=${r.planId}${r.orderId ? `&order=${r.orderId}` : ''}`)
        setFailure(r)
      } else if (start) {
        const r = await bookAction({ service, dogIds, start, promotionCode: promo || undefined, note: note || undefined, useCredit })
        if (r.ok) return router.push(`/app/book/done?order=${r.orderId}`)
        setFailure(r)
      }
    } finally {
      setPaying(false)
    }
  }

  function pickNearby(iso: string) {
    setFailure(null)
    setDate(localDay(iso))
    setStart(iso)
    setStep(3)
  }

  const reviewLines = useMemo(() => (quoted ? checkoutLines(quoted.lines, quoted.total, credit) : []), [quoted, credit])
  const needsCard = total != null && total - credit > 0 && !card

  return (
    <div className="flex flex-col gap-lg">
      <Stepper steps={STEPS} current={step} label="Booking steps" />

      {step === 0 ? (
        <section aria-labelledby="s0" className="flex flex-col gap-md">
          <h2 id="s0" className="text-heading">
            Dog and service
          </h2>
          <RadioGroup
            legend="Service"
            name="service"
            value={service}
            onChange={(v) => setService(v as BookService['code'])}
            options={p.services.map((s) => ({ value: s.code, label: s.name, help: `${formatCents(s.oneOffCents)} one time, ${formatCents(s.planCents)} on a plan` }))}
          />
          <fieldset className="flex flex-col gap-xs">
            <legend className="text-label">Dogs (up to 2 a visit)</legend>
            {p.dogs.map((d) => (
              <Checkbox
                key={d.id}
                label={d.name}
                checked={dogIds.includes(d.id)}
                disabled={!d.ready || (!dogIds.includes(d.id) && dogIds.length >= 2)}
                help={d.ready ? undefined : `Needs ${d.missing.join(' and ')}.`}
                onChange={(e) => setDogIds((ids) => (e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id)))}
              />
            ))}
            {p.dogs.some((d) => !d.ready) ? (
              <Link href="/app/dogs" className={cx('min-h-tap self-start py-sm text-body underline', focusRing)}>
                Finish your dog profiles
              </Link>
            ) : null}
          </fieldset>
          <Switch
            label="Make this recurring"
            checked={recurring}
            disabled={p.hasLivePlan}
            onChange={setRecurring}
            help={p.hasLivePlan ? 'You already have a plan. Change it on the plans page.' : '2 or more visits a week at plan prices, charged weekly, 4-week minimum.'}
          />
        </section>
      ) : null}

      {step === 1 && !recurring ? (
        <section aria-labelledby="s1" className="flex flex-col gap-md">
          <h2 id="s1" className="text-heading">
            Day and time
          </h2>
          <DatePicker
            label="Day"
            value={date}
            min={p.today}
            max={p.maxDate}
            onChange={(d) => {
              setDate(d)
              setStart(null)
            }}
          />
          {slotsError ? <Banner tone="warning">{slotsError}</Banner> : null}
          <TimePicker
            label="Start time"
            loading={slotsLoading}
            slots={slots.map<TimeSlot>((s) => ({ value: s.value, label: s.label, available: s.available, reason: s.reason }))}
            value={chosenSlot?.value}
            onChange={(v) => setStart(slots.find((s) => s.value === v)?.start ?? null)}
            help="Only times a walker can take are open. Tap a closed time to see why."
          />
          {chosenSlot?.sameDay ? (
            <Banner tone="warning" title="Same-day booking">
              This walk starts in under 12 hours, so a same-day fee of {formatCents(p.sameDayCents)} applies.
            </Banner>
          ) : null}
        </section>
      ) : null}

      {step === 1 && recurring ? (
        <section aria-labelledby="s1p" className="flex flex-col gap-md">
          <h2 id="s1p" className="text-heading">
            Days and times each week
          </h2>
          <DatePicker label="First day of the plan" value={planStart} min={p.today} max={p.planMaxDate} onChange={setPlanStart} />
          <ul className="flex flex-col gap-sm">
            {plan.map((r, i) => (
              <li key={i} className="flex flex-wrap items-end gap-sm">
                <Select
                  label={`Visit ${i + 1} day`}
                  options={PLAN_DAYS}
                  value={r.weekday}
                  onChange={(e) => setPlan((rows) => rows.map((x, j) => (j === i ? { ...x, weekday: e.target.value } : x)))}
                />
                <Select
                  label={`Visit ${i + 1} time`}
                  options={TIMES}
                  value={r.time}
                  onChange={(e) => setPlan((rows) => rows.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)))}
                />
                <Button variant="ghost" disabled={plan.length <= 2} onClick={() => setPlan((rows) => rows.filter((_, j) => j !== i))} aria-label={`Remove visit ${i + 1}`}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <div>
            <Button variant="secondary" disabled={plan.length >= 14} onClick={() => setPlan((rows) => [...rows, { weekday: '5', time: rows.at(-1)?.time ?? '09:00' }])}>
              Add a visit
            </Button>
          </div>
          <p className="text-small text-secondary">We check every visit of the first 4 weeks for a free walker before you pay.</p>
        </section>
      ) : null}

      {step === 2 ? (
        <section aria-labelledby="s2" className="flex flex-col gap-md">
          <h2 id="s2" className="text-heading">
            Notes for the walker
          </h2>
          {recurring ? (
            <p className="text-body">Your dog profile already tells walkers what they need. You can add a note to any single walk later.</p>
          ) : (
            <TextArea label="Anything for this walk" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} help="For example, the gate sticks, or your dog is shy with bikes." />
          )}
        </section>
      ) : null}

      {step >= 3 ? (
        <section aria-labelledby="s3" className="flex flex-col gap-md" aria-busy={reviewLoading}>
          <h2 id="s3" className="text-heading">
            {step === 3 ? 'Review' : 'Pay'}
          </h2>
          {reviewError ? <Banner tone="error">{reviewError}</Banner> : null}
          {!recurring && quoted ? (
            <Card className="flex flex-col gap-sm">
              <p className="text-body font-bold">
                {svc.name}, {start ? when(start) : ''}
              </p>
              <p className="text-small text-secondary">{p.dogs.filter((d) => dogIds.includes(d.id)).map((d) => d.name).join(' and ')}</p>
              <Receipt>
                {reviewLines.map((l) => (
                  <PriceLine key={l.key} label={l.label} cents={l.cents} variant={l.variant} note={l.note} />
                ))}
              </Receipt>
            </Card>
          ) : null}
          {!recurring && step === 3 ? (
            <div className="flex flex-wrap items-end gap-sm">
              <TextField
                label="Promo code"
                value={promoInput}
                onChange={(e) => setPromoInput(e.target.value)}
                autoComplete="off"
                maxLength={40}
                error={promo && quoted?.promotionError ? quoted.promotionError : undefined}
                help={quoted?.promotion ? `${quoted.promotion.code.toUpperCase()} is applied.` : undefined}
              />
              <Button variant="secondary" onClick={() => setPromo(promoInput.trim())}>
                Apply
              </Button>
              {promo ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setPromo('')
                    setPromoInput('')
                  }}
                >
                  Remove code
                </Button>
              ) : null}
            </div>
          ) : null}
          {recurring && preview ? (
            <Card className="flex flex-col gap-sm">
              {preview.conflicts.length ? (
                <Banner tone="warning" title="No walker is free for some visits">
                  {preview.conflicts.slice(0, 3).map((c) => when(c.start)).join(', ')}
                  {preview.conflicts.length > 3 ? ` and ${preview.conflicts.length - 3} more` : ''}. Try another time for that visit.
                </Banner>
              ) : null}
              <p className="text-body">
                Each week: {formatCents(preview.weeklyCents)} at plan prices. The 4-week minimum runs until {longDay(preview.minEndOn)}.
              </p>
              <p className="text-body">
                Today we charge the rest of this week, {longDay(preview.firstWeek.from)} to {longDay(preview.firstWeek.to)}. Then we charge each Sunday at 6:00 PM for the week ahead, starting{' '}
                {longDay(preview.firstSundayChargeOn)}.
              </p>
              <Receipt label="This week">
                {preview.firstWeek.visits.map((v) => (
                  <PriceLine key={v.start} label={when(v.start)} note={v.lines.filter((l) => l.key !== 'base').map((l) => l.label).join(', ') || undefined} cents={v.cents} />
                ))}
                {preview.firstWeek.visits.length === 0 ? <PriceLine label="No visits left this week" cents={0} /> : null}
                <PriceLine label="This week" cents={preview.firstWeek.totalCents} variant="total" />
                {credit > 0 ? <PriceLine label="Credit applied" cents={credit} variant="credit" /> : null}
                {credit > 0 ? <PriceLine label="To pay by card" cents={preview.firstWeek.totalCents - credit} variant="total" /> : null}
              </Receipt>
            </Card>
          ) : null}
          {p.creditCents > 0 && total != null && total > 0 ? (
            <RadioGroup
              legend={`You have ${formatCents(p.creditCents)} in credit`}
              name="credit"
              value={useCredit ? 'apply' : 'card'}
              onChange={(v) => setUseCredit(v === 'apply')}
              options={[
                { value: 'apply', label: 'Apply credit', help: `${formatCents(Math.min(p.creditCents, total))} comes off this payment.` },
                { value: 'card', label: 'Use card only', help: 'Keep your credit for later.' },
              ]}
            />
          ) : null}
        </section>
      ) : null}

      {step === 4 ? (
        <section aria-labelledby="s4" className="flex flex-col gap-md">
          <h3 id="s4" className="text-body font-bold">
            Payment
          </h3>
          {total != null && total - credit <= 0 ? <p className="text-body">Your credit covers this. Nothing is charged to your card.</p> : null}
          {card ? (
            <div className="flex flex-wrap items-center gap-sm">
              <span className="flex-1 text-body">{card.label}</span>
              <Button variant="ghost" onClick={() => setAdding(true)}>
                Use another card
              </Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              Add a card
            </Button>
          )}
          {failure ? (
            <Banner
              tone="error"
              title={failure.code === 'no_walker_available' ? 'That time is no longer open' : failure.code === 'no_card' ? 'Add a card' : 'Payment failed'}
              action={
                failure.code === 'PAYMENT_FAILED' || failure.code === 'no_card' ? (
                  <Button variant="secondary" onClick={() => setAdding(true)}>
                    Update card
                  </Button>
                ) : undefined
              }
            >
              {failure.message} {failure.code === 'PAYMENT_FAILED' ? 'Nothing was booked.' : ''}
            </Banner>
          ) : null}
          {failure?.nearby?.length ? (
            <div className="flex flex-wrap gap-sm" role="group" aria-label="Nearby open times">
              {failure.nearby.map((t) => (
                <Button key={t} variant="secondary" onClick={() => pickNearby(t)}>
                  {when(t)}
                </Button>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {stepError ? <Banner tone="error">{stepError}</Banner> : null}

      <div className="flex flex-wrap items-center gap-md rounded-card border border-default bg-surface p-md">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-small text-secondary">{recurring ? 'Today' : total == null ? 'From' : 'Total'}</span>
          <span className="font-serif text-price">{runningTotal == null ? 'Shown at review' : formatCents(Math.max(0, runningTotal - (step >= 3 ? credit : 0)))}</span>
        </div>
        {step > 0 ? (
          <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={paying}>
            Back
          </Button>
        ) : null}
        {step < 4 ? (
          <Button onClick={next} loading={step === 3 && reviewLoading} disabled={step === 3 && (!!reviewError || (recurring ? !preview || preview.conflicts.length > 0 : !quoted || !!quoted.promotionError))}>
            Continue
          </Button>
        ) : (
          <Button onClick={pay} loading={paying} disabled={needsCard || reviewLoading || total == null}>
            {recurring ? 'Start plan' : 'Pay and book'}
          </Button>
        )}
      </div>

      <AddCardDialog
        open={adding}
        onClose={() => setAdding(false)}
        publishableKey={p.publishableKey}
        onSaved={(c) => {
          setCards((cs) => [{ id: c.id, label: `${c.brand.charAt(0).toUpperCase()}${c.brand.slice(1)} ending in ${c.last4}`, isDefault: true }, ...cs.map((x) => ({ ...x, isDefault: false }))])
          setFailure(null)
        }}
      />
    </div>
  )
}
