'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { formatCents } from '@opc/core'
import { clockFromHHMM, dayAndClock } from '@/lib/format'
import { ACCESS_METHOD_WORDS, SECRET_ACCESS_FIELDS, SECRET_ACCESS_LABELS } from '@opc/core/schemas'
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Chip,
  DatePicker,
  PriceLine,
  RadioGroup,
  Receipt,
  Select,
  TextArea,
  TextField,
  TimePicker,
  cx,
  focusRing,
  type TimeSlot,
} from '@opc/ui'
import type { Slot } from '@/server/booking'
import type { PlanPreview } from '@/server/plans'
import type { StayQuote } from '@/server/sitting'
import { bookAction, bookStayAction, planPreviewAction, quoteAction, quoteStayAction, startPlanAction, timesAction } from '@/app/app/book/actions'
import { saveHomeAccessAction } from '@/server/intakeActions'
import { AddCardDialog } from '@/components/billing/PaymentMethods'
import { HomeAccessForm, type AccessView } from '@/components/intake/HomeAccessForm'
import { checkoutLines, type QuoteLine } from './quoteLines'
import { TakenTime, WaitlistList } from './TakenTime'
import type { WaitlistEntry } from '@/server/waitlist'

export type WalkCode = 'walk30' | 'walk60' | 'checkin15'
export type SitCode = 'dropin30' | 'overnight'
export type BookDog = { id: string; name: string; ready: boolean; missing: string[] }
export type BookService = {
  code: WalkCode | SitCode
  category: 'walk' | 'sitting'
  name: string
  blurb: string
  minutes: number
  oneOffCents: number
  planCents: number
  /** What a second dog adds to each visit, one-off and on a weekly plan. */
  extraDogOneOffCents?: number
  extraDogPlanCents?: number
}
export type BookCard = { id: string; label: string; isDefault: boolean }
export type BookAccess = (AccessView & { setAt: string | null }) | null

export type BookFlowProps = {
  dogs: BookDog[]
  services: BookService[]
  today: string
  maxDate: string
  planMaxDate: string
  cards: BookCard[]
  creditCents: number
  sameDayCents: number
  /** Free cancellation window in hours (config cancellation.freeHours). */
  freeCancelHours: number
  publishableKey: string | null
  startRecurring: boolean
  hasLivePlan: boolean
  access: BookAccess
  revealHours: number
  dropinTimes: readonly string[]
  overnightTimes: readonly string[]
  maxStayDays: number
  welcome: boolean
  initialCategory?: 'walk' | 'sitting'
  /** Rebook from a walk report (O-05): the same service and dogs, still ready ones only. */
  initialService?: BookService['code']
  initialDogIds?: string[]
  /** From a waitlist message: open on this day and time. */
  initialDate?: string
  initialTime?: string
  /** The owner's live waitlist requests. */
  waitlist?: WaitlistEntry[]
}

type Step = 'what' | 'when' | 'access' | 'pay'
const STEPS: { key: Step; label: string }[] = [
  { key: 'what', label: 'Service' },
  { key: 'when', label: 'When' },
  { key: 'access', label: 'Home access' },
  { key: 'pay', label: 'Review and pay' },
]
const TZ = 'America/New_York'
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const PLAN_DAYS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: DAYS[d]! }))
const clock = clockFromHHMM
const TIMES = Array.from({ length: 27 }, (_, i) => {
  const m = 7 * 60 + i * 30
  const value = `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`
  return { value, label: clock(value) }
})
const when = dayAndClock
const asDate = (d: string) => new Date(`${d}T12:00:00Z`)
const longDay = (d: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(asDate(d))
const shortDay = (d: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(asDate(d))
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
const addDays = (d: string, n: number) => {
  const x = asDate(d)
  x.setUTCDate(x.getUTCDate() + n)
  return x.toISOString().slice(0, 10)
}
const daysBetween = (a: string, b: string) => Math.round((asDate(b).getTime() - asDate(a).getTime()) / 86_400_000)
const names = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

type PlanRow = { weekday: string; time: string }
type Quoted = { lines: QuoteLine[]; total: number; promotion: { code: string } | null; promotionError: string | null }
type Failure = { code: string; message: string; nearby?: string[] }

/** A big tappable option card: a radio in a card, with a title, a line of help and a price. */
function OptionCard({ selected, onSelect, title, help, price, badge, disabled, name }: { selected: boolean; onSelect: () => void; title: ReactNode; help?: ReactNode; price?: ReactNode; badge?: string; disabled?: boolean; name: string }) {
  return (
    <label
      className={cx(
        'relative flex min-h-tap cursor-pointer items-start gap-md rounded-card border bg-surface p-md transition-colors',
        selected ? 'border-2 border-primary bg-accent-tint' : 'border-default hover:border-control',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <input type="radio" name={name} className={cx('mt-xs size-icon shrink-0 accent-current', focusRing)} checked={selected} disabled={disabled} onChange={onSelect} />
      <span className="flex min-w-0 flex-1 flex-col gap-xs">
        <span className="flex flex-wrap items-center gap-sm">
          <span className="text-body font-bold">{title}</span>
          {badge ? <span className="rounded-full bg-success-tint px-sm text-small font-bold">{badge}</span> : null}
        </span>
        {help ? <span className="text-small text-secondary">{help}</span> : null}
      </span>
      {price ? <span className="shrink-0 text-right text-body font-bold">{price}</span> : null}
    </label>
  )
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id={id} className="font-serif text-heading">
          {title}
        </h2>
        {intro ? <p className="text-body text-secondary">{intro}</p> : null}
      </div>
      {children}
    </section>
  )
}

/** O-02 Book: walks (one time or a weekly plan) and pet sitting stays, in four short steps with a running total. */
export function BookFlow(p: BookFlowProps) {
  const router = useRouter()
  const top = useRef<HTMLDivElement>(null)
  const readyDogs = p.dogs.filter((d) => d.ready)
  const initialSvc = p.services.find((s) => s.code === p.initialService)
  const [category, setCategory] = useState<'walk' | 'sitting'>(initialSvc?.category ?? p.initialCategory ?? 'walk')
  const deepLink = Boolean(p.initialDate && p.initialTime && initialSvc?.category === 'walk' && (p.initialDogIds ?? []).length)
  const [step, setStep] = useState<Step>(deepLink ? 'when' : 'what')
  const [service, setService] = useState<BookService['code']>(initialSvc?.code ?? (p.initialCategory === 'sitting' ? 'dropin30' : 'walk30'))
  const rebookDogs = (p.initialDogIds ?? []).filter((id) => readyDogs.some((d) => d.id === id))
  const [dogIds, setDogIds] = useState<string[]>(rebookDogs.length ? rebookDogs : readyDogs.length <= 2 ? readyDogs.map((d) => d.id) : [])
  const [recurring, setRecurring] = useState(p.startRecurring && !p.hasLivePlan)

  // Walks, one time.
  const [date, setDate] = useState(p.initialDate && p.initialDate >= p.today && p.initialDate <= p.maxDate ? p.initialDate : p.today)
  // A time to select once the day's times load (a suggestion on another day, or a waitlist link).
  const [pending, setPending] = useState<string | null>(deepLink ? (p.initialTime ?? null) : null)
  const [taken, setTaken] = useState<{ value: string; start: string; label: string; canWait: boolean } | null>(null)
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  // Walks, a weekly plan.
  const [plan, setPlan] = useState<PlanRow[]>([
    { weekday: '1', time: '09:00' },
    { weekday: '3', time: '09:00' },
  ])
  const [planStart, setPlanStart] = useState(p.today)
  // Pet sitting.
  const [from, setFrom] = useState(addDays(p.today, 2))
  const [to, setTo] = useState(addDays(p.today, 4))
  const [sitTimes, setSitTimes] = useState<string[]>(['08:00', '17:00'])
  const [nightTime, setNightTime] = useState('19:00')
  const [stay, setStay] = useState<StayQuote | null>(null)
  const [stayLoading, setStayLoading] = useState(false)
  const [stayError, setStayError] = useState<string | null>(null)

  // Home access.
  const [accessSet, setAccessSet] = useState(Boolean(p.access?.setAt))
  const [accessOk, setAccessOk] = useState(false)
  const [editingAccess, setEditingAccess] = useState(false)

  const [note, setNote] = useState('')
  const [promoOpen, setPromoOpen] = useState(false)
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
  const sitting = svc.category === 'sitting'
  const isPlan = !sitting && recurring
  const card = cards.find((c) => c.isDefault) ?? cards[0] ?? null
  const chosenDogs = p.dogs.filter((d) => dogIds.includes(d.id))
  const stepIndex = STEPS.findIndex((s) => s.key === step)
  const stayTimes = service === 'overnight' ? [nightTime] : sitTimes
  const stayInput = { service, dogIds, from, to, times: stayTimes }
  const walkCode = service as WalkCode

  function go(s: Step) {
    setStepError(null)
    setFailure(null)
    setStep(s)
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function pickCategory(c: 'walk' | 'sitting') {
    setCategory(c)
    setService(c === 'sitting' ? 'dropin30' : 'walk30')
    setStart(null)
  }

  // G-10: the times the booking guard allows, for the chosen day, service and dogs.
  useEffect(() => {
    if (sitting || isPlan || step !== 'when' || dogIds.length === 0) return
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
  }, [sitting, isPlan, step, service, dogIds, date])

  // Select the pending time once its day has loaded; if it is taken again, show the alternatives.
  useEffect(() => {
    if (!pending || slotsLoading || !slots.length) return
    const hit = slots.find((x) => x.value === pending || x.start === pending)
    setPending(null)
    if (!hit) return
    if (hit.available) {
      setStart(hit.start)
      setTaken(null)
    } else openTaken(hit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, slots, slotsLoading])

  function openTaken(x: Slot) {
    if (x.reason?.startsWith('Book at least')) return setTaken(null)
    setTaken({ value: x.value, start: x.start, label: x.label, canWait: Boolean(x.reason?.startsWith('No walker')) })
  }

  // A live stay quote while choosing days, so the total and any closed visits show as they pick.
  const stayKey = JSON.stringify(stayInput)
  useEffect(() => {
    if (!sitting || dogIds.length === 0 || (step !== 'when' && step !== 'pay')) return
    let live = true
    setStayLoading(true)
    setStayError(null)
    const t = setTimeout(() => {
      quoteStayAction(stayInput).then((r) => {
        if (!live) return
        setStayLoading(false)
        if (!r.ok) {
          setStay(null)
          return setStayError(r.message)
        }
        setStay(r.data)
      })
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sitting, stayKey, step])

  // Review: the quote for a one-off walk, or the plan preview with its first partial week.
  useEffect(() => {
    if (step !== 'pay' || sitting) return
    let live = true
    setReviewLoading(true)
    setReviewError(null)
    if (isPlan) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, sitting, isPlan, start, promo, service, dogIds, planStart, plan, useCredit])

  function planVisits() {
    return plan.map((r) => ({ service, weekday: Number(r.weekday), startLocalTime: r.time, dogIds }))
  }

  const total = sitting ? (stay?.totalCents ?? null) : isPlan ? (preview?.firstWeek.totalCents ?? null) : step === 'pay' ? (quoted?.total ?? null) : null
  const credit = useCredit && total != null ? Math.min(p.creditCents, total) : 0
  const chosenSlot = slots.find((s) => s.start === start) ?? null
  const estimate = sitting || isPlan ? null : svc.oneOffCents

  function next() {
    setStepError(null)
    if (step === 'what') {
      if (dogIds.length === 0) return setStepError('Choose who this is for.')
      return go('when')
    }
    if (step === 'when') {
      if (sitting) {
        if (stayError) return setStepError(stayError)
        if (!stay) return setStepError('One moment, we are checking those days.')
        if (stay.conflicts.length) return setStepError('Some visits are not open. Change those days or times first.')
      } else if (isPlan) {
        if (plan.length < 2) return setStepError('A plan needs 2 or more walks a week.')
        if (new Set(plan.map((r) => `${r.weekday}-${r.time}`)).size !== plan.length) return setStepError('Two walks share the same day and time.')
      } else if (!start) return setStepError('Choose a start time.')
      return go('access')
    }
    if (step === 'access') {
      if (!accessSet) return setStepError('Save how your walker gets in to keep going.')
      if (!accessOk) return setStepError('Check the box to confirm your access details are still right.')
      return go('pay')
    }
  }

  async function pay() {
    setPaying(true)
    setFailure(null)
    try {
      const common = { useCredit, accessConfirmed: true, note: note.trim() || undefined }
      if (sitting) {
        const r = await bookStayAction({ ...stayInput, ...common })
        if (r.ok) return router.push(`/app/book/done?order=${r.orderId}`)
        setFailure(r)
        if (r.conflicts?.length) setStepError('Some visits filled up. Go back to change those days or times.')
      } else if (isPlan) {
        const r = await startPlanAction({ visits: planVisits(), startDate: planStart, ...common })
        if (r.ok) return router.push(`/app/book/done?plan=${r.planId}${r.orderId ? `&order=${r.orderId}` : ''}`)
        setFailure(r)
      } else if (start) {
        const r = await bookAction({ service, dogIds, start, promotionCode: promo || undefined, ...common })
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
  }

  const reviewLines = useMemo(() => {
    if (sitting) return stay ? checkoutLines(stay.lines, stay.totalCents, credit) : []
    return quoted ? checkoutLines(quoted.lines, quoted.total, credit) : []
  }, [sitting, stay, quoted, credit])
  const needsCard = total != null && total - credit > 0 && !card
  const canPay = !paying && !reviewLoading && !stayLoading && total != null && !needsCard && (sitting ? !!stay && !stay.conflicts.length : isPlan ? !!preview && !preview.conflicts.length : !!quoted && !quoted.promotionError)

  const walks = p.services.filter((s) => s.category === 'walk')
  const sits = p.services.filter((s) => s.category === 'sitting')
  const dateStrip = Array.from({ length: 14 }, (_, i) => addDays(p.today, i)).filter((d) => d <= p.maxDate)

  const summary = (() => {
    const who = chosenDogs.length ? names(chosenDogs.map((d) => d.name)) : 'your dog'
    if (sitting) {
      const n = stay?.visits.length ?? 0
      return `${svc.name} for ${who}, ${shortDay(from)} to ${shortDay(to)}${n ? ` (${n} ${service === 'overnight' ? (n === 1 ? 'night' : 'nights') : n === 1 ? 'visit' : 'visits'})` : ''}`
    }
    if (isPlan) return `${svc.name} for ${who}, ${plan.length} times a week`
    return `${svc.name} for ${who}${start ? `, ${when(start)}` : ''}`
  })()

  const barLabel = total != null ? (isPlan ? 'Due today' : 'Total') : sitting ? (stayLoading ? 'Checking' : 'Total') : isPlan ? 'Plan price' : 'From'
  const barValue =
    total != null ? formatCents(Math.max(0, total - (step === 'pay' ? credit : 0))) : isPlan ? `${formatCents(svc.planCents)} a walk` : estimate != null ? formatCents(estimate) : '—'

  return (
    <div ref={top} className="flex scroll-mt-lg flex-col gap-lg pb-3xl">
      {p.welcome && step === 'what' ? (
        <Banner tone="success" title="Your profile is done">
          Now pick what you need. It takes about a minute, and you can cancel free up to {p.freeCancelHours} hours before.
        </Banner>
      ) : null}

      <ol className="grid grid-cols-4 gap-xs" aria-label="Booking steps">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex flex-col gap-xs" aria-current={s.key === step ? 'step' : undefined}>
            <span className={cx('h-xs rounded-full', i <= stepIndex ? 'bg-accent' : 'bg-page border border-default')} />
            <span className={cx('text-small', i === stepIndex ? 'font-bold text-primary' : 'text-secondary', 'hidden sm:block')}>{s.label}</span>
          </li>
        ))}
      </ol>
      <p className="text-label text-secondary sm:hidden">
        Step {stepIndex + 1} of 4: {STEPS[stepIndex]!.label}
      </p>

      {step === 'what' ? (
        <>
          <div role="radiogroup" aria-label="What do you need?" className="grid grid-cols-2 gap-sm">
            {(
              [
                ['walk', 'Dog walks', 'A walk while you are at work or busy'],
                ['sitting', 'Pet sitting', 'Care at home while you are away'],
              ] as const
            ).map(([c, title, help]) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={category === c}
                onClick={() => pickCategory(c)}
                className={cx(
                  'flex min-h-tap-lg flex-col items-start gap-xs rounded-card border p-md text-left transition-colors',
                  focusRing,
                  category === c ? 'border-2 border-primary bg-accent-tint' : 'border-default bg-surface hover:border-control',
                )}
              >
                <span className="font-serif text-heading">{title}</span>
                <span className="text-small text-secondary">{help}</span>
              </button>
            ))}
          </div>

          <Section id="svc" title={category === 'walk' ? 'Choose a walk' : 'Choose the kind of care'}>
            <div className="flex flex-col gap-sm">
              {(category === 'walk' ? walks : sits).map((s) => (
                <OptionCard
                  key={s.code}
                  name="service"
                  selected={service === s.code}
                  onSelect={() => setService(s.code)}
                  title={s.name}
                  help={s.blurb}
                  badge={s.code === 'walk30' ? 'Most popular' : undefined}
                  price={
                    <span className="flex flex-col items-end">
                      <span>{formatCents(s.oneOffCents)}</span>
                      <span className="text-small font-normal text-secondary">{s.code === 'overnight' ? 'a night' : 'a visit'}</span>
                    </span>
                  }
                />
              ))}
            </div>
          </Section>

          {category === 'walk' ? (
            <Section id="freq" title="How often?">
              <div className="grid gap-sm sm:grid-cols-2">
                <OptionCard name="freq" selected={!recurring} onSelect={() => setRecurring(false)} title="Just once" help="Book a single walk." price={formatCents(svc.oneOffCents)} />
                <OptionCard
                  name="freq"
                  selected={recurring}
                  disabled={p.hasLivePlan}
                  onSelect={() => setRecurring(true)}
                  title="Every week"
                  badge={svc.planCents < svc.oneOffCents ? `Save ${formatCents(svc.oneOffCents - svc.planCents)}` : undefined}
                  help={p.hasLivePlan ? 'You already have a plan. Change it on the plans page.' : '2 or more walks a week, the same days and times. Charged weekly, 4-week minimum.'}
                  price={formatCents(svc.planCents)}
                />
              </div>
            </Section>
          ) : null}

          <Section id="dogs" title="Who is this for?" intro={p.dogs.length > 2 ? 'Up to 2 dogs a visit.' : undefined}>
            <div className="flex flex-wrap gap-sm">
              {p.dogs.map((d) => (
                <Chip
                  key={d.id}
                  selected={dogIds.includes(d.id)}
                  disabled={!d.ready || (!dogIds.includes(d.id) && dogIds.length >= 2)}
                  onToggle={(on) => setDogIds((ids) => (on ? [...ids, d.id] : ids.filter((x) => x !== d.id)))}
                >
                  {d.name}
                </Chip>
              ))}
            </div>
            {p.dogs.some((d) => !d.ready) ? (
              <p className="text-small text-secondary">
                {names(p.dogs.filter((d) => !d.ready).map((d) => d.name))} needs {p.dogs.find((d) => !d.ready)!.missing.join(' and ')} first.{' '}
                <Link href="/app/dogs" className={cx('underline', focusRing)}>
                  Add it now
                </Link>
              </p>
            ) : null}
            {dogIds.length > 1 ? (
              <p className="text-small text-secondary">
                {(() => {
                  const extra = recurring && !sitting ? svc.extraDogPlanCents : svc.extraDogOneOffCents
                  return extra ? `A second dog adds ${formatCents(extra)} ${service === 'overnight' ? 'a night' : 'a visit'}. You see the full price before you confirm.` : 'A second dog adds a small fee. You see the full price before you confirm.'
                })()}
              </p>
            ) : null}
          </Section>
        </>
      ) : null}

      {step === 'when' && !sitting && !isPlan ? (
        <Section id="when" title="Pick a day and time" intro={`${svc.name} for ${names(chosenDogs.map((d) => d.name))}.`}>
          {p.waitlist?.length ? <WaitlistList entries={p.waitlist} onChange={() => router.refresh()} /> : null}
          <div className="-mx-md flex gap-sm overflow-x-auto px-md pb-xs" role="radiogroup" aria-label="Day">
            {dateStrip.map((d) => {
              const on = d === date
              const dt = asDate(d)
              return (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={longDay(d)}
                  onClick={() => {
                    setDate(d)
                    setStart(null)
                    setTaken(null)
                  }}
                  className={cx(
                    'flex min-w-tap-lg shrink-0 flex-col items-center rounded-card border px-sm py-sm transition-colors',
                    focusRing,
                    on ? 'border-2 border-primary bg-accent-tint' : 'border-default bg-surface hover:border-control',
                  )}
                >
                  <span className="text-small text-secondary">{d === p.today ? 'Today' : d === addDays(p.today, 1) ? 'Tmrw' : DAYS[dt.getUTCDay()]!.slice(0, 3)}</span>
                  <span className="font-serif text-heading">{dt.getUTCDate()}</span>
                  <span className="text-small text-secondary">{new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(dt)}</span>
                </button>
              )
            })}
          </div>
          <details className="text-small">
            <summary className={cx('min-h-tap cursor-pointer py-sm text-secondary underline', focusRing)}>Pick a later day</summary>
            <DatePicker
              label="Day"
              value={date}
              min={p.today}
              max={p.maxDate}
              onChange={(d) => {
                if (!d) return
                setDate(d)
                setStart(null)
                setTaken(null)
              }}
            />
          </details>
          {slotsError ? <Banner tone="warning">{slotsError}</Banner> : null}
          <TimePicker
            label={`Start time on ${longDay(date)}`}
            loading={slotsLoading}
            slots={slots.map<TimeSlot>((s) => ({ value: s.value, label: s.label, available: s.available, reason: s.reason, note: s.bestFit ? 'Best fit' : undefined }))}
            value={chosenSlot?.value}
            onChange={(v) => {
              setTaken(null)
              setStart(slots.find((s) => s.value === v)?.start ?? null)
            }}
            onUnavailable={(v) => {
              const x = slots.find((s) => s.value === v)
              if (x) openTaken(x)
            }}
            wanted={taken?.value}
            help={
              slots.length && !slots.some((s) => s.available)
                ? 'This day is fully booked. Tap the time you would like to see the nearest openings, or join its waitlist.'
                : slots.some((s) => s.bestFit)
                  ? 'Best fit times slot neatly into our route that day. Crossed-out times are taken: tap one for the nearest alternatives or to join its waitlist.'
                  : 'Crossed-out times are taken: tap one for the nearest alternatives or to join its waitlist.'
            }
          />
          {taken ? (
            <TakenTime
              service={service}
              dogIds={dogIds}
              wanted={taken.start}
              wantedLabel={taken.label}
              dayLabel={longDay(date)}
              canWait={taken.canWait}
              onClose={() => setTaken(null)}
              onJoined={() => router.refresh()}
              onPick={(o) => {
                setTaken(null)
                if (o.date === date) setStart(o.start)
                else {
                  setStart(null)
                  setDate(o.date)
                  setPending(o.start)
                }
              }}
            />
          ) : null}
          {chosenSlot?.sameDay ? (
            <Banner tone="warning" title="Same-day booking">
              This walk starts in under 12 hours, so a same-day fee of {formatCents(p.sameDayCents)} applies.
            </Banner>
          ) : null}
        </Section>
      ) : null}

      {step === 'when' && isPlan ? (
        <Section id="when" title="Your weekly walks" intro="Pick the days and times. We keep the same walker on them when we can.">
          <DatePicker label="First week starts" value={planStart} min={p.today} max={p.planMaxDate} onChange={setPlanStart} />
          <ul className="flex flex-col gap-sm">
            {plan.map((r, i) => (
              <li key={i} className="flex flex-wrap items-end gap-sm rounded-card border border-default bg-surface p-sm">
                <Select label={`Walk ${i + 1}`} options={PLAN_DAYS} value={r.weekday} onChange={(e) => setPlan((rows) => rows.map((x, j) => (j === i ? { ...x, weekday: e.target.value } : x)))} />
                <Select label="At" options={TIMES} value={r.time} onChange={(e) => setPlan((rows) => rows.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)))} />
                <Button variant="ghost" disabled={plan.length <= 2} onClick={() => setPlan((rows) => rows.filter((_, j) => j !== i))} aria-label={`Remove walk ${i + 1}`}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <div>
            <Button variant="secondary" disabled={plan.length >= 14} onClick={() => setPlan((rows) => [...rows, { weekday: String((Number(rows.at(-1)?.weekday ?? 1) + 2) % 7), time: rows.at(-1)?.time ?? '09:00' }])}>
              Add another walk
            </Button>
          </div>
          <p className="text-small text-secondary">
            {plan.length} walks a week at {formatCents(svc.planCents)} each, about {formatCents(plan.length * svc.planCents)} a week. We check the first 4 weeks for an open walker before you pay.
          </p>
        </Section>
      ) : null}

      {step === 'when' && sitting ? (
        <Section
          id="when"
          title={service === 'overnight' ? 'When are you away?' : 'Which days do you need visits?'}
          intro={service === 'overnight' ? 'Your sitter arrives in the evening and stays until after breakfast.' : 'Pick the first and last day, then the times you want a visit each day.'}
        >
          <div className="grid gap-md sm:grid-cols-2">
            <DatePicker
              label={service === 'overnight' ? 'First night' : 'First day'}
              value={from}
              min={p.today}
              max={p.maxDate}
              onChange={(d) => {
                if (!d) return
                setFrom(d)
                if (to < d) setTo(service === 'overnight' ? addDays(d, 1) : d)
              }}
            />
            <DatePicker
              label={service === 'overnight' ? 'Home again (morning)' : 'Last day'}
              value={to}
              min={service === 'overnight' ? addDays(from, 1) : from}
              max={[p.maxDate, addDays(from, p.maxStayDays)].sort()[0]}
              onChange={(d) => d && setTo(d)}
            />
          </div>
          {service === 'overnight' ? (
            <fieldset className="flex flex-col gap-sm">
              <legend className="text-label">Sitter arrives around</legend>
              <div className="flex flex-wrap gap-sm">
                {p.overnightTimes.map((t) => (
                  <Chip key={t} selected={nightTime === t} onToggle={() => setNightTime(t)}>
                    {clock(t)}
                  </Chip>
                ))}
              </div>
            </fieldset>
          ) : (
            <fieldset className="flex flex-col gap-sm">
              <legend className="text-label">Visits each day (pick up to 3)</legend>
              <div className="flex flex-wrap gap-sm">
                {p.dropinTimes.map((t) => {
                  const on = sitTimes.includes(t)
                  return (
                    <Chip key={t} selected={on} disabled={!on && sitTimes.length >= 3} onToggle={(v) => setSitTimes((xs) => (v ? [...xs, t].sort() : xs.length > 1 ? xs.filter((x) => x !== t) : xs))}>
                      {clock(t)}
                    </Chip>
                  )
                })}
              </div>
              <p className="text-small text-secondary">Most dogs do well with a morning and an evening visit.</p>
            </fieldset>
          )}
          {stayError ? <Banner tone="error">{stayError}</Banner> : null}
          {stay ? (
            <Card className="flex flex-col gap-sm" aria-busy={stayLoading}>
              <p className="text-body font-bold">
                {stay.visits.length} {service === 'overnight' ? (stay.visits.length === 1 ? 'night' : 'nights') : stay.visits.length === 1 ? 'visit' : 'visits'}, {formatCents(stay.totalCents)}
              </p>
              {stay.conflicts.length ? (
                <Banner tone="warning" title="Some visits are not open">
                  {stay.conflicts
                    .slice(0, 4)
                    .map((c) => `${c.label} (${c.reason?.toLowerCase() ?? 'not open'})`)
                    .join(', ')}
                  {stay.conflicts.length > 4 ? ` and ${stay.conflicts.length - 4} more` : ''}. Change those days or times.
                </Banner>
              ) : (
                <p className="text-small text-secondary">Every visit is open. {service === 'overnight' ? 'Your pick-up morning has no visit.' : ''}</p>
              )}
            </Card>
          ) : null}
        </Section>
      ) : null}

      {step === 'access' ? (
        <Section
          id="access"
          title={accessSet && !editingAccess ? 'Is this still right?' : 'How will we get in?'}
          intro={accessSet && !editingAccess ? 'Your walker uses these details to get in. Check them before each booking.' : 'We ask once. Next time you just confirm it.'}
        >
          {accessSet && !editingAccess && p.access ? (
            <Card className="flex flex-col gap-sm">
              <p className="text-body font-bold">{ACCESS_METHOD_WORDS[p.access.method]}</p>
              <dl className="grid gap-xs text-small sm:grid-cols-2">
                {SECRET_ACCESS_FIELDS.filter((f) => p.access!.secrets[f]?.saved).map((f) => (
                  <div key={f} className="flex gap-xs">
                    <dt className="text-secondary">{SECRET_ACCESS_LABELS[f]}:</dt>
                    <dd>{p.access!.secrets[f]!.masked}</dd>
                  </div>
                ))}
                {(
                  [
                    ['Parking', p.access.parkingNotes],
                    ['Your dog will be', p.access.petLocationInHome],
                    ['Leash', p.access.leashLocation],
                    ['Waste bags', p.access.wasteBagsLocation],
                    ['Water and food', p.access.waterFoodLocation],
                  ] as const
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="flex gap-xs">
                      <dt className="text-secondary">{k}:</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </dl>
              <div className="flex flex-wrap items-center gap-md border-t border-default pt-sm">
                <Checkbox label="Yes, these are still right" checked={accessOk} onChange={(e) => setAccessOk(e.target.checked)} />
                <Button variant="ghost" onClick={() => setEditingAccess(true)}>
                  Change them
                </Button>
              </div>
            </Card>
          ) : (
            <Card>
              <HomeAccessForm
                initial={p.access}
                formId="book-access"
                revealHours={p.revealHours}
                save={async (input) => {
                  const r = await saveHomeAccessAction(input)
                  return r.ok ? { ok: true } : { ok: false, message: r.message, errors: ('errors' in r ? r.errors : undefined) as Record<string, string> | undefined }
                }}
                onSaved={() => {
                  const first = !accessSet
                  setAccessSet(true)
                  setAccessOk(true)
                  setEditingAccess(false)
                  router.refresh()
                  if (first) go('pay')
                }}
              />
            </Card>
          )}
          <TextArea
            label={sitting ? 'Anything else for your sitter? (optional)' : 'Anything else for this walk? (optional)'}
            maxLength={1000}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            help={isPlan ? 'This goes on your first walk. Your dog profile covers the rest.' : 'For example, the gate sticks, or your dog is shy with bikes.'}
          />
        </Section>
      ) : null}

      {step === 'pay' ? (
        <Section id="pay" title="Review and pay">
          {reviewError ? <Banner tone="error">{reviewError}</Banner> : null}
          <Card className="flex flex-col gap-sm" aria-busy={reviewLoading || stayLoading}>
            <div className="flex items-start justify-between gap-md">
              <p className="text-body font-bold">{summary}</p>
              <Button variant="ghost" onClick={() => go('when')}>
                Edit
              </Button>
            </div>
            {!isPlan && reviewLines.length ? (
              <Receipt>
                {reviewLines.map((l) => (
                  <PriceLine key={l.key} label={l.label} cents={l.cents} variant={l.variant} note={l.note} />
                ))}
              </Receipt>
            ) : null}
            {isPlan && preview ? (
              <>
                {preview.conflicts.length ? (
                  <Banner tone="warning" title="No walker is free for some walks">
                    {preview.conflicts.slice(0, 3).map((c) => when(c.start)).join(', ')}
                    {preview.conflicts.length > 3 ? ` and ${preview.conflicts.length - 3} more` : ''}. Go back and try another time for that walk.
                  </Banner>
                ) : null}
                <p className="text-body">
                  {formatCents(preview.weeklyCents)} a week. Today we charge the rest of this week ({shortDay(preview.firstWeek.from)} to {shortDay(preview.firstWeek.to)}); then each Sunday evening for the
                  week ahead, starting {longDay(preview.firstSundayChargeOn)}. The 4-week minimum runs until {longDay(preview.minEndOn)}.
                </p>
                <Receipt label="This week">
                  {preview.firstWeek.visits.map((v) => (
                    <PriceLine key={v.start} label={when(v.start)} note={v.lines.filter((l) => l.key !== 'base').map((l) => l.label).join(', ') || undefined} cents={v.cents} />
                  ))}
                  {preview.firstWeek.visits.length === 0 ? <PriceLine label="No walks left this week" cents={0} /> : null}
                  <PriceLine label="Due today" cents={preview.firstWeek.totalCents} variant="total" />
                  {credit > 0 ? <PriceLine label="Credit applied" cents={credit} variant="credit" /> : null}
                  {credit > 0 ? <PriceLine label="To pay by card" cents={preview.firstWeek.totalCents - credit} variant="total" /> : null}
                </Receipt>
              </>
            ) : null}
          </Card>

          {!sitting && !isPlan ? (
            promoOpen || promo ? (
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
            ) : (
              <button type="button" className={cx('min-h-tap self-start text-small text-secondary underline', focusRing)} onClick={() => setPromoOpen(true)}>
                Have a promo code?
              </button>
            )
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

          <Card className="flex flex-col gap-sm">
            <p className="text-label">Payment</p>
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
          </Card>

          <ul className="flex flex-col gap-xs text-small text-secondary">
            <li>{!sitting && !isPlan && start && new Date(start).getTime() - Date.now() < p.freeCancelHours * 3_600_000 ? `This walk is less than ${p.freeCancelHours} hours away, so a fee applies if you cancel or move it.` : `Free cancellation up to ${p.freeCancelHours} hours before.`}</li>
            <li>A photo and a note from every visit, sent to your phone.</li>
            <li>A local Oakwood walker who knows your dog’s profile.</li>
          </ul>

          {failure ? (
            <Banner
              tone="error"
              title={failure.code === 'no_walker_available' || failure.code === 'NO_WALKER_AVAILABLE' ? 'That time is no longer open' : failure.code === 'no_card' ? 'Add a card' : failure.code.startsWith('ACCESS') || failure.code === 'NO_ACCESS' ? 'Check home access' : 'Payment failed'}
              action={
                failure.code === 'PAYMENT_FAILED' || failure.code === 'no_card' ? (
                  <Button variant="secondary" onClick={() => setAdding(true)}>
                    Update card
                  </Button>
                ) : failure.code === 'NO_ACCESS' || failure.code === 'ACCESS_UNCONFIRMED' ? (
                  <Button variant="secondary" onClick={() => go('access')}>
                    Go to home access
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
        </Section>
      ) : null}

      {stepError ? <Banner tone="error">{stepError}</Banner> : null}

      <div className="sticky bottom-tap-lg z-20 -mx-md flex items-center gap-md border-t border-default bg-surface px-md py-sm shadow-float md:bottom-0 md:mx-0 md:rounded-card md:border">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-small text-secondary">{barLabel}</span>
          <span className="font-serif text-price">{barValue}</span>
        </div>
        {stepIndex > 0 ? (
          <Button variant="ghost" onClick={() => go(STEPS[stepIndex - 1]!.key)} disabled={paying}>
            Back
          </Button>
        ) : null}
        {step !== 'pay' ? (
          step === 'access' && (!accessSet || editingAccess) ? (
            <Button type="submit" form="book-access">
              {accessSet ? 'Save changes' : 'Save and continue'}
            </Button>
          ) : (
            <Button onClick={next} loading={step === 'when' && sitting && stayLoading}>
              Continue
            </Button>
          )
        ) : (
          <Button onClick={pay} loading={paying} loadingLabel="Booking" disabled={!canPay}>
            {isPlan ? 'Start plan' : total != null && total - credit > 0 ? `Pay ${formatCents(total - credit)}` : 'Book now'}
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
