import 'server-only'
import type { Config, SittingServiceCode } from '@opc/config'
import { ErrorCode, addLocalDays, err, formatClock, formatShortDate, isBookable, localDate, ok, zonedToUtc, type Result } from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, type Tx } from '@/lib/db'
import { quoteLines, type QuoteLine } from '@/components/booking/quoteLines'
import { markFailed, markPaid, payOrder, type PayOutcome } from './payments'
import {
  BOOK_DAYS_AHEAD,
  bookingLock,
  earliestBookable,
  inHold,
  insertLines,
  insertShift,
  loadGuardContext,
  notifyPaymentFailed,
  notifyReceipt,
  prepare,
  priceOneOff,
  visitFor,
  type GuardContext,
  type Prepared,
} from './booking'

/**
 * Pet sitting (0027): a stay over a date range, booked as one order. A drop-in stay is one or more
 * visits a day at the times the owner picks; an overnight stay is one visit a night, starting in the
 * evening. Each visit is its own shift, priced like a one-off visit and checked against the booking
 * guard, so the schedule, the walker app, payouts and reports need nothing new.
 */

export const MAX_STAY_NIGHTS = 21
export const MAX_STAY_VISITS = 63
export const DROPIN_TIMES = ['07:00', '08:00', '09:00', '11:00', '12:00', '13:00', '16:00', '17:00', '18:00', '19:00', '20:00'] as const
export const OVERNIGHT_TIMES = ['18:00', '19:00', '20:00', '21:00'] as const

const time = z.string().regex(/^\d{2}:\d{2}$/)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const stayInput = z
  .object({
    service: z.enum(['dropin30', 'overnight']),
    dogIds: z.array(z.string().uuid()).min(1).max(4),
    from: day,
    to: day,
    times: z.array(time).min(1).max(3),
    note: z.string().trim().max(1000).optional().transform((v) => v || undefined),
    useCredit: z.boolean().default(true),
  })
  .refine((v) => v.to >= v.from, { message: 'The last day is before the first.', path: ['to'] })
  .refine((v) => v.service !== 'overnight' || v.times.length === 1, { message: 'Pick one arrival time for overnights.', path: ['times'] })
  .refine((v) => v.times.every((t) => ((v.service === 'overnight' ? OVERNIGHT_TIMES : DROPIN_TIMES) as readonly string[]).includes(t)), {
    message: 'Pick one of the offered times.',
    path: ['times'],
  })
export type StayInput = z.input<typeof stayInput>

export type StayVisit = { start: string; label: string; cents: number; available: boolean; reason?: string }
export type StayQuote = {
  service: SittingServiceCode
  visits: StayVisit[]
  totalCents: number
  /** Unavailable visits; the stay can be booked only when this is empty. */
  conflicts: StayVisit[]
  lines: QuoteLine[]
}

/** Every visit start in the stay, in order. An overnight's last day is the morning it ends, so it gets no visit. */
export function stayStarts(service: SittingServiceCode, from: string, to: string, times: readonly string[], tz: string): Date[] {
  const out: Date[] = []
  const lastNight = service === 'overnight' && to > from ? addLocalDays(to, -1) : to
  for (let d = from; d <= lastNight; d = addLocalDays(d, 1)) for (const t of [...times].sort()) out.push(zonedToUtc(d, t, tz))
  return out
}

function why(ctx: GuardContext, prep: Prepared, start: Date, now: Date, cfg: Config, service: SittingServiceCode): string | null {
  if (start.getTime() < earliestBookable(now).getTime()) return 'Too soon to book'
  if (ctx.blackoutDates?.has(localDate(start, cfg.timezone))) return 'We are closed that day'
  if (inHold(ctx, prep.place.householdId, start)) return 'Paused for the weather'
  const visit = visitFor(prep.place, service, prep.dogs, start, cfg)
  if (!visit) return 'We are still confirming your address'
  if (!isBookable(visit, ctx.openShifts, ctx.walkers, now, cfg)) return 'No sitter free then'
  return null
}

async function priceStay(c: Tx, s: Session, i: z.output<typeof stayInput>, now: Date, cfg: Config): Promise<Result<{ prep: Prepared; quote: StayQuote; priced: { start: Date; q: Awaited<ReturnType<typeof priceOneOff>> }[] }>> {
  const today = localDate(now, cfg.timezone)
  if (i.from < today || i.to > addLocalDays(today, BOOK_DAYS_AHEAD)) return err(ErrorCode.INVALID_INPUT, `Pick days in the next ${BOOK_DAYS_AHEAD} days.`)
  if (addLocalDays(i.from, MAX_STAY_NIGHTS) < i.to) return err(ErrorCode.INVALID_INPUT, `A stay can be up to ${MAX_STAY_NIGHTS} days. Book a longer trip as two stays.`)
  const p = await prepare(c, s.userId, i.service, i.dogIds)
  if (!p.ok) return p
  const starts = stayStarts(i.service, i.from, i.to, i.times, cfg.timezone)
  if (!starts.length) return err(ErrorCode.INVALID_INPUT, 'Pick at least one night.')
  if (starts.length > MAX_STAY_VISITS) return err(ErrorCode.INVALID_INPUT, `That is more than ${MAX_STAY_VISITS} visits. Book it as two stays.`)
  const span = cfg.prices[i.service].minutes * 60_000
  const ctx = await loadGuardContext(c, starts[0]!, new Date(starts.at(-1)!.getTime() + span))
  const priced = []
  const visits: StayVisit[] = []
  for (const start of starts) {
    const q = await priceOneOff(c, p.data, i.service, start, undefined, now, cfg)
    if (!q.ok) return q
    const reason = why(ctx, p.data, start, now, cfg, i.service)
    priced.push({ start, q })
    visits.push({
      start: start.toISOString(),
      label: `${formatShortDate(start, cfg.timezone)} at ${formatClock(start, cfg.timezone)}`,
      cents: q.data.quote.customerPriceCents,
      available: reason == null,
      ...(reason ? { reason } : {}),
    })
  }
  const totalCents = visits.reduce((n, v) => n + v.cents, 0)
  // One summary line per kind of charge across the stay: "Drop-in visit x 6", "Second dog x 6", fees.
  const sums = new Map<string, QuoteLine & { n: number }>()
  for (const { q } of priced) {
    if (!q.ok) continue
    for (const l of q.data.lines) {
      const cur = sums.get(l.key)
      if (cur) {
        cur.cents += l.cents
        cur.n += 1
      } else sums.set(l.key, { ...l, n: 1 })
    }
  }
  const lines = [...sums.values()].map(({ n, ...l }) => ({ ...l, label: n > 1 ? `${l.label} × ${n}` : l.label }))
  return ok({ prep: p.data, priced, quote: { service: i.service, visits, totalCents, conflicts: visits.filter((v) => !v.available), lines } })
}

export async function quoteStay(s: Session, raw: unknown, now = new Date()): Promise<Result<StayQuote>> {
  const i = stayInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, i.error.issues[0]?.message ?? 'Pick your days and times.')
  const cfg = await getConfig()
  return withService(async (c) => {
    const r = await priceStay(c, s, i.data, now, cfg)
    return r.ok ? ok(r.data.quote) : r
  })
}

export type StayResult =
  | { ok: true; orderId: string; shiftIds: string[]; chargedCents: number; creditCents: number }
  | { ok: false; code: string; message: string; conflicts?: StayVisit[]; orderId?: string }

/** One order for the whole stay: every visit is re-checked under the booking lock, then the total is charged once. */
export async function bookStay(s: Session, raw: unknown, now = new Date()): Promise<StayResult> {
  const i = stayInput.safeParse(raw)
  if (!i.success) return { ok: false, code: ErrorCode.INVALID_INPUT, message: i.error.issues[0]?.message ?? 'Pick your days and times.' }
  const cfg = await getConfig()
  return withService(async (c): Promise<StayResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    await bookingLock(c)
    const r = await priceStay(c, s, i.data, now, cfg)
    if (!r.ok) return r
    const { prep, quote, priced } = r.data
    if (quote.conflicts.length) {
      return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'Some visits are no longer open. Change those days or times.', conflicts: quote.conflicts }
    }
    const first = priced[0]!.start
    const last = priced.at(-1)!.start
    const kind = i.data.service === 'overnight' ? 'Overnight stay' : 'Pet sitting'
    const description = `${kind}, ${formatShortDate(first, cfg.timezone)}${priced.length > 1 ? ` to ${formatShortDate(last, cfg.timezone)}` : ''} (${priced.length} ${i.data.service === 'overnight' ? (priced.length === 1 ? 'night' : 'nights') : priced.length === 1 ? 'visit' : 'visits'})`
    const sum = (k: 'promotionCents' | 'surchargesCents') => priced.reduce((n, p) => n + (p.q.ok ? p.q.data.quote[k] : 0), 0)
    const order = (
      await c.query(
        `insert into public.orders (household_id, kind, amount_cents, discount_cents, surcharge_cents, promotion_id, status, description)
         values ($1, 'one_off', $2, $3, $4, null, 'pending', $5) returning id`,
        [prep.place.householdId, quote.totalCents, sum('promotionCents'), sum('surchargesCents'), description],
      )
    ).rows[0].id as string
    const outcome: PayOutcome = await payOrder(c, {
      orderId: order,
      householdId: prep.place.householdId,
      amountCents: quote.totalCents,
      useCredit: i.data.useCredit,
      customerId: prep.customerId,
      description,
      attempt: 1,
    })
    if (!outcome.ok) {
      await insertLines(c, order, quote.lines, null)
      await markFailed(c, order, outcome, now, null)
      await notifyPaymentFailed(c, { ownerId: s.userId, householdId: prep.place.householdId, orderId: order, amountCents: outcome.cardCents, message: outcome.message, attempt: 1 })
      return { ok: false, code: outcome.code === 'no_card' ? 'no_card' : ErrorCode.PAYMENT_FAILED, message: outcome.message, orderId: order }
    }
    const shiftIds: string[] = []
    for (const { start, q } of priced) {
      if (!q.ok) continue
      const id = await insertShift(
        c,
        { householdId: prep.place.householdId, orderId: order, planVisitId: null, serviceId: prep.serviceId, service: i.data.service, tier: 'one_off', start, dogs: prep.dogs, quote: q.data.quote, distanceMiles: prep.place.distanceMiles, note: i.data.note ?? null },
        now,
        cfg,
      )
      await insertLines(c, order, quoteLines(q.data.quote), id, `${formatShortDate(start, cfg.timezone)}: `)
      shiftIds.push(id)
    }
    await markPaid(c, order, outcome)
    await notifyReceipt(c, s.userId, order, quote.totalCents)
    return { ok: true, orderId: order, shiftIds, chargedCents: outcome.cardCents, creditCents: outcome.appliedCents }
  })
}
