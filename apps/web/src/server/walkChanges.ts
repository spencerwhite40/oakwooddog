import 'server-only'
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import {
  BOOKING_LEAD_HOURS,
  ErrorCode,
  addLocalDays,
  cancelOutcome,
  cancelTierWords,
  err,
  formatClock,
  formatShortDate,
  isBookable,
  localDate,
  ok,
  quoteVisit,
  rescheduleOutcome,
  visitShare,
  walkerCancelBonus,
  zonedToUtc,
  type CancelOutcome,
  type Result,
  type ReturnChoice,
  type VisitPaid,
} from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, withUser, type Tx } from '@/lib/db'
import { payments } from '@/lib/stripe'
import { repriceShift } from '@/lib/walkerJobs'
import { serviceName } from '@/components/booking/quoteLines'
import { BOOK_DAYS_AHEAD, bookingLock, earliestBookable, holidayDates, loadGuardContext, nearbyTimes, notifyPaymentFailed, slotsFor, visitFor, type GuardContext, type Slot } from './booking'
import { markFailed, markPaid, ownerHousehold, payOrder } from './payments'

/**
 * WP-3.15 owner cancels and reschedules (P-02, P-03; E2, E9, E10, E11).
 *
 * Both run in one service-role transaction: they write shifts, the credit ledger, refunds, orders and payout
 * lines, which owners can only read. The household always comes from the session and the shift row is locked
 * before any money moves. The fee shown to the owner is checked again at confirm; if time has moved the walk
 * into another tier, nothing changes and the new figures go back to the owner.
 */

const DAY_MS = 86_400_000
const CHANGEABLE = new Set(['open', 'claimed'])

type ShiftRow = {
  id: string
  household_id: string
  order_id: string | null
  plan_visit_id: string | null
  service_id: string
  service_code: ServiceCode
  tier: 'one_off' | 'recurring'
  scheduled_start: Date
  duration_min: number
  dog_ids: string[]
  dog_count: number
  customer_price_cents: number
  state: string
  walker_id: string | null
  same_day: boolean
  holiday: boolean
  weather_hold_id: string | null
}

const SHIFT_SELECT = `select s.id, s.household_id, s.order_id, s.plan_visit_id, s.service_id, sv.code as service_code, s.tier, s.scheduled_start,
  s.duration_min, s.dog_ids, s.dog_count, public.shift_price_cents(s.id) as customer_price_cents, s.state, s.walker_id, s.same_day, s.holiday, s.weather_hold_id
  from public.shifts s join public.services sv on sv.id = s.service_id`

/** Why this walk cannot be changed online right now, or null. */
export function changeBlock(sh: Pick<ShiftRow, 'state' | 'scheduled_start' | 'weather_hold_id'>, now: Date): string | null {
  if (!CHANGEABLE.has(sh.state)) return sh.state === 'cancelled' ? 'This walk is already cancelled.' : 'This walk has started or ended, so it can no longer be changed here.'
  if (new Date(sh.scheduled_start).getTime() <= now.getTime()) return 'This walk has started, so it can no longer be changed here.'
  if (sh.weather_hold_id) return 'This walk is on a weather hold. Choose what you would like on the hold page.'
  return null
}

/** What the household paid for this visit, split between credit and card, from its order. */
async function paidFor(c: Tx, sh: Pick<ShiftRow, 'order_id' | 'customer_price_cents'>): Promise<VisitPaid & { paymentIntentId: string | null }> {
  if (!sh.order_id) return { creditCents: 0, cardCents: 0, paymentIntentId: null }
  const o = (
    await c.query(
      `select o.amount_cents, o.credit_applied_cents, o.card_cents, o.status, o.stripe_payment_intent_id,
              coalesce((select sum(r.amount_cents) from public.refunds r where r.order_id = o.id), 0)::int as refunded
         from public.orders o where o.id = $1`,
      [sh.order_id],
    )
  ).rows[0]
  if (!o || !['paid', 'partially_refunded'].includes(o.status)) return { creditCents: 0, cardCents: 0, paymentIntentId: null }
  const share = visitShare(
    { amountCents: o.amount_cents, creditCents: o.credit_applied_cents, cardCents: o.card_cents, cardRefundableCents: Math.max(0, o.card_cents - o.refunded) },
    sh.customer_price_cents,
  )
  return { ...share, paymentIntentId: o.stripe_payment_intent_id }
}

// ---------- P-02 preview ----------

export type CancelPreview = {
  shiftId: string
  priceCents: number
  feeCents: number
  pct: number
  band: CancelOutcome['band']
  tierWords: string
  /** What comes back to the owner: the price less the fee, never more than was paid. */
  remainderCents: number
  /** Most of the remainder that can go back to the card (the rest returns as credit). */
  cardAvailableCents: number
  walkerAssigned: boolean
}

function previewOf(sh: ShiftRow, paid: VisitPaid, now: Date, cfg: Config): CancelPreview {
  const out = cancelOutcome({ priceCents: sh.customer_price_cents, start: new Date(sh.scheduled_start), now, paid, choice: 'card', walkerClaimed: sh.state === 'claimed' }, cfg)
  return {
    shiftId: sh.id,
    priceCents: sh.customer_price_cents,
    feeCents: out.feeCents,
    pct: out.pct,
    band: out.band,
    tierWords: cancelTierWords(out.band, cfg),
    remainderCents: out.toCreditCents + out.toCardCents,
    cardAvailableCents: out.cardAvailableCents,
    walkerAssigned: sh.state === 'claimed',
  }
}

/** The P-02 figures for each of these walks right now, read as the owner under row-level security. */
export async function cancelPreviews(s: Session, shiftIds: string[], now = new Date()): Promise<Record<string, CancelPreview>> {
  if (!shiftIds.length) return {}
  const cfg = await getConfig()
  return withUser(s.userId, async (c) => {
    const rows: ShiftRow[] = (await c.query(`${SHIFT_SELECT} where s.id = any($1::uuid[])`, [shiftIds])).rows
    const out: Record<string, CancelPreview> = {}
    for (const sh of rows) {
      if (changeBlock(sh, now)) continue
      out[sh.id] = previewOf(sh, await paidFor(c, sh), now, cfg)
    }
    return out
  })
}

// ---------- P-02 cancel ----------

export const cancelInput = z.object({
  shiftId: z.string().uuid(),
  choice: z.enum(['credit', 'card']).default('credit'),
  expectedFeeCents: z.coerce.number().int().min(0).optional(),
})

export type CancelResult =
  | { ok: true; feeCents: number; toCreditCents: number; toCardCents: number; refundFailed: boolean; walkerBonusCents: number }
  | { ok: false; code: string; message: string; preview?: CancelPreview }

async function lockedShift(c: Tx, ownerId: string, shiftId: string): Promise<ShiftRow | null> {
  const h = await ownerHousehold(c, ownerId)
  if (!h) return null
  return ((await c.query(`${SHIFT_SELECT} where s.id = $1 and s.household_id = $2 for update of s`, [shiftId, h.id])).rows[0] as ShiftRow | undefined) ?? null
}

async function payWalkerBonus(c: Tx, sh: ShiftRow, bonusCents: number, now: Date, cfg: Config) {
  if (!sh.walker_id || bonusCents <= 0) return
  await c.query(`insert into public.payout_lines (walker_id, shift_id, pay_cents, kind, earned_on) values ($1, $2, $3, 'cancellation_pay', $4::date)`, [
    sh.walker_id,
    sh.id,
    bonusCents,
    localDate(now, cfg.timezone),
  ])
  await c.query(`select public.outbox($1, 'cancellation_pay', $2, now(), $3)`, [sh.walker_id, { shift_id: sh.id, amount_cents: bonusCents }, `cancellation_pay:${sh.id}:${sh.walker_id}`])
}

export async function cancelWalk(s: Session, raw: unknown, now = new Date()): Promise<CancelResult> {
  const i = cancelInput.safeParse(raw)
  if (!i.success) return { ok: false, code: ErrorCode.INVALID_INPUT, message: 'We could not find that walk.' }
  const cfg = await getConfig()
  return withService(async (c): Promise<CancelResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    const sh = await lockedShift(c, s.userId, i.data.shiftId)
    if (!sh) return { ok: false, code: ErrorCode.NOT_FOUND, message: 'We could not find that walk.' }
    const blocked = changeBlock(sh, now)
    if (blocked) return { ok: false, code: ErrorCode.ILLEGAL_TRANSITION, message: blocked }
    // Credit, refunds and the ledger for this household wait on this lock, as at checkout.
    await c.query(`select pg_advisory_xact_lock(hashtextextended('credit:' || $1::text, 0))`, [sh.household_id])
    const paid = await paidFor(c, sh)
    const choice: ReturnChoice = i.data.choice
    const out = cancelOutcome({ priceCents: sh.customer_price_cents, start: new Date(sh.scheduled_start), now, paid, choice, walkerClaimed: sh.state === 'claimed' }, cfg)
    if (i.data.expectedFeeCents !== undefined && i.data.expectedFeeCents !== out.feeCents) {
      return { ok: false, code: 'FEE_CHANGED', message: 'The fee changed because the walk is now closer. Check the new amounts.', preview: previewOf(sh, paid, now, cfg) }
    }

    // The card part goes first, so a refund the card network refuses stays as credit instead.
    let toCard = out.toCardCents
    let refundFailed = false
    let refundId: string | null = null
    if (toCard > 0) {
      if (!paid.paymentIntentId) {
        toCard = 0
        refundFailed = true
      } else {
        try {
          refundId = (await payments().refund({ paymentIntentId: paid.paymentIntentId, amountCents: toCard, idempotencyKey: `cancel:${sh.id}` })).id
        } catch (e) {
          console.error('[cancel] refund failed', (e as Error).message)
          toCard = 0
          refundFailed = true
        }
      }
    }
    const returned = out.toCreditCents + out.toCardCents
    const toCredit = returned - toCard

    await c.query(`select set_config('app.shift_event', 'owner_cancelled', true), set_config('app.shift_event_payload', $1, true)`, [
      JSON.stringify({ fee_cents: out.feeCents, pct: out.pct, to_credit_cents: toCredit, to_card_cents: toCard }),
    ])
    await c.query(
      `update public.shifts set state = 'cancelled', cancelled_at = $2, cancelled_by = 'owner', cancel_reason = 'owner',
              cancel_fee_cents = $3, cancel_credit_cents = $4, cancel_refund_cents = $5 where id = $1`,
      [sh.id, now, out.feeCents, toCredit, toCard],
    )
    // E9: the remainder enters the ledger; a card refund is recorded as leaving it again, so the history is whole.
    if (returned > 0) {
      await c.query(
        `insert into public.credit_ledger (household_id, delta_cents, reason, shift_id, order_id, note, created_by) values ($1, $2, 'owner_cancel_remainder', $3, $4, $5, $6)`,
        [sh.household_id, returned, sh.id, sh.order_id, out.feeCents > 0 ? `Cancelled with a ${out.pct}% fee` : 'Cancelled free', s.userId],
      )
    }
    if (toCard > 0 && refundId) {
      await c.query(
        `insert into public.credit_ledger (household_id, delta_cents, reason, shift_id, order_id, note, created_by) values ($1, $2, 'refunded_to_card', $3, $4, 'Cancelled walk', $5)`,
        [sh.household_id, -toCard, sh.id, sh.order_id, s.userId],
      )
      await c.query(
        `insert into public.refunds (order_id, amount_cents, reason, issued_by, stripe_refund_id) values ($1, $2, 'Cancelled walk', $3, $4)
         on conflict (stripe_refund_id) where stripe_refund_id is not null do nothing`,
        [sh.order_id, toCard, s.userId, refundId],
      )
      await c.query(
        `update public.orders o set status = case when coalesce((select sum(r.amount_cents) from public.refunds r where r.order_id = o.id), 0) >= o.card_cents
                then 'refunded'::public.order_status else 'partially_refunded'::public.order_status end
          where o.id = $1 and o.status in ('paid', 'partially_refunded')`,
        [sh.order_id],
      )
    }
    if (sh.walker_id && sh.state === 'claimed') {
      await c.query(`update public.chat_threads set closes_at = now() where shift_id = $1 and walker_id = $2`, [sh.id, sh.walker_id])
      await c.query(`select public.outbox($1, 'shift_cancelled_by_owner', $2, now(), $3)`, [sh.walker_id, { shift_id: sh.id }, `owner_cancel:${sh.id}`])
      await payWalkerBonus(c, sh, out.walkerBonusCents, now, cfg)
    }
    await c.query(`select public.outbox($1, 'walk_cancelled', $2, now(), $3)`, [s.userId, { shift_id: sh.id, amount_cents: returned }, `walk_cancelled:${sh.id}`])
    if (out.feeCents > 0) await c.query(`select public.outbox($1, 'cancel_fee_charged', $2, now(), $3)`, [s.userId, { shift_id: sh.id, amount_cents: out.feeCents }, `cancel_fee:${sh.id}`])
    return { ok: true, feeCents: out.feeCents, toCreditCents: toCredit, toCardCents: toCard, refundFailed, walkerBonusCents: sh.state === 'claimed' ? out.walkerBonusCents : 0 }
  })
}

// ---------- P-03 reschedule ----------

type Prepared = { sh: ShiftRow; place: Parameters<typeof visitFor>[0]; dogs: { id: string; sizeClass: SizeClass | null }[] }

async function prepare(c: Tx, sh: ShiftRow): Promise<Prepared> {
  const h = (await c.query(`select id, lat, lng, in_service_area, distance_miles_from_oakwood from public.households where id = $1`, [sh.household_id])).rows[0]
  const dogs = (await c.query(`select id, size_class from public.dogs where id = any($1::uuid[]) order by name`, [sh.dog_ids])).rows.map((d) => ({ id: d.id as string, sizeClass: (d.size_class as SizeClass) ?? null }))
  return {
    sh,
    dogs,
    place: {
      householdId: h.id,
      home: h.lat == null || h.lng == null ? null : { lat: h.lat, lng: h.lng },
      inServiceArea: h.in_service_area,
      distanceMiles: h.distance_miles_from_oakwood == null ? 0 : Number(h.distance_miles_from_oakwood),
    },
  }
}

/** The guard as if this walk were not booked yet: its own open row and its walker's hold on the old time are left out. */
function withoutShift(ctx: GuardContext, sh: ShiftRow): GuardContext {
  const t = new Date(sh.scheduled_start).getTime()
  return {
    openShifts: ctx.openShifts.filter((v) => v.id !== sh.id),
    walkers: ctx.walkers.map((w) => (w.id === sh.walker_id ? { ...w, claimed: w.claimed.filter((iv) => iv.start.getTime() !== t) } : w)),
  }
}

/** E11: the new time is quoted again for its own same-day and holiday rules; base, dogs, area and any promotion stay. */
async function newPriceFor(c: Tx, p: Prepared, start: Date, now: Date, cfg: Config): Promise<number> {
  const day = localDate(start, cfg.timezone)
  const holidays = await holidayDates(c, day, day)
  const q = quoteVisit({ service: p.sh.service_code, tier: p.sh.tier, dogCount: p.sh.dog_count, start, distanceMiles: p.place.distanceMiles, promotion: null, now, holidays }, cfg)
  if (!q.ok) return p.sh.customer_price_cents
  const oldTime = (p.sh.same_day ? cfg.surcharges.sameDayCents : 0) + (p.sh.holiday ? cfg.surcharges.holidayCents : 0)
  return Math.max(0, p.sh.customer_price_cents - oldTime + q.data.sameDayCents + q.data.holidayCents)
}

export type RescheduleQuote = {
  start: string
  label: string
  oldPriceCents: number
  newPriceCents: number
  feeCents: number
  free: boolean
  /** Above zero is charged to credit then card; below zero comes back as credit. */
  differenceCents: number
  sameDay: boolean
  holiday: boolean
}

const timesInput = z.object({ shiftId: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export type RescheduleTimes = { slots: Slot[]; freeUntil: string | null; message: string | null }

/** G-10 for P-03: only times the booking guard can cover, with this walk itself taken out of the count. */
export async function rescheduleTimes(s: Session, raw: unknown, now = new Date()): Promise<Result<RescheduleTimes>> {
  const i = timesInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'Pick a day.')
  const cfg = await getConfig()
  const today = localDate(now, cfg.timezone)
  if (i.data.date < today || i.data.date > addLocalDays(today, BOOK_DAYS_AHEAD)) return err(ErrorCode.INVALID_INPUT, `Pick a day in the next ${BOOK_DAYS_AHEAD} days.`)
  // Service role: the guard reads every walker's availability and every open walk (G1); the walk is checked as the owner's first.
  return withService(async (c) => {
    const h = await ownerHousehold(c, s.userId)
    const sh = h ? ((await c.query(`${SHIFT_SELECT} where s.id = $1 and s.household_id = $2`, [i.data.shiftId, h.id])).rows[0] as ShiftRow | undefined) : undefined
    if (!sh) return err(ErrorCode.NOT_FOUND, 'We could not find that walk.')
    const blocked = changeBlock(sh, now)
    if (blocked) return err(ErrorCode.ILLEGAL_TRANSITION, blocked)
    const p = await prepare(c, sh)
    const dayStart = zonedToUtc(i.data.date, '00:00', cfg.timezone)
    const ctx = withoutShift(await loadGuardContext(c, new Date(dayStart.getTime() - DAY_MS), new Date(dayStart.getTime() + 2 * DAY_MS)), sh)
    const probe = visitFor(p.place, sh.service_code, p.dogs, dayStart, cfg)
    if (!probe) return ok({ slots: [], freeUntil: null, message: 'We are still confirming your address on the map, so times cannot be offered yet.' })
    const { start: _s, ...base } = { ...probe, id: sh.id }
    const oldStart = new Date(sh.scheduled_start).getTime()
    const slots = slotsFor(base, i.data.date, ctx, now, cfg).filter((x) => new Date(x.start).getTime() !== oldStart)
    const freeUntil = new Date(oldStart - cfg.cancellation.freeHours * 3_600_000)
    return ok({ slots, freeUntil: freeUntil > now ? freeUntil.toISOString() : null, message: null })
  })
}

const quoteInput = z.object({ shiftId: z.string().uuid(), start: z.string().datetime() })

async function quoteFor(c: Tx, p: Prepared, start: Date, now: Date, cfg: Config): Promise<RescheduleQuote> {
  const newPrice = await newPriceFor(c, p, start, now, cfg)
  const r = rescheduleOutcome({ oldPriceCents: p.sh.customer_price_cents, oldStart: new Date(p.sh.scheduled_start), newPriceCents: newPrice, now }, cfg)
  const day = localDate(start, cfg.timezone)
  const holidays = await holidayDates(c, day, day)
  return {
    start: start.toISOString(),
    label: `${formatShortDate(start, cfg.timezone)} at ${formatClock(start, cfg.timezone)}`,
    oldPriceCents: p.sh.customer_price_cents,
    newPriceCents: newPrice,
    feeCents: r.feeCents,
    free: r.free,
    differenceCents: r.differenceCents,
    sameDay: start.getTime() - now.getTime() < cfg.surcharges.sameDayHours * 3_600_000,
    holiday: holidays.includes(day),
  }
}

/** P-03 price difference and fee note for one offered time. */
export async function quoteReschedule(s: Session, raw: unknown, now = new Date()): Promise<Result<RescheduleQuote>> {
  const i = quoteInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'Pick a new time.')
  const cfg = await getConfig()
  return withUser(s.userId, async (c) => {
    const sh = (await c.query(`${SHIFT_SELECT} where s.id = $1`, [i.data.shiftId])).rows[0] as ShiftRow | undefined
    if (!sh) return err(ErrorCode.NOT_FOUND, 'We could not find that walk.')
    const blocked = changeBlock(sh, now)
    if (blocked) return err(ErrorCode.ILLEGAL_TRANSITION, blocked)
    return ok(await quoteFor(c, await prepare(c, sh), new Date(i.data.start), now, cfg))
  })
}

export const rescheduleInput = z.object({
  shiftId: z.string().uuid(),
  start: z.string().datetime(),
  expectedDifferenceCents: z.coerce.number().int().optional(),
})

export type RescheduleResult =
  | { ok: true; start: string; feeCents: number; differenceCents: number; chargedCents: number; creditCents: number; releasedWalker: boolean }
  | { ok: false; code: string; message: string; nearby?: string[]; quote?: RescheduleQuote }

export async function rescheduleWalk(s: Session, raw: unknown, now = new Date()): Promise<RescheduleResult> {
  const i = rescheduleInput.safeParse(raw)
  if (!i.success) return { ok: false, code: ErrorCode.INVALID_INPUT, message: 'Pick a new time.' }
  const cfg = await getConfig()
  const start = new Date(i.data.start)
  if (start.getTime() < earliestBookable(now).getTime()) return { ok: false, code: ErrorCode.TOO_SOON, message: `Pick a time at least ${BOOKING_LEAD_HOURS} hours from now.` }
  if (localDate(start, cfg.timezone) > addLocalDays(localDate(now, cfg.timezone), BOOK_DAYS_AHEAD)) {
    return { ok: false, code: ErrorCode.INVALID_INPUT, message: `Pick a day in the next ${BOOK_DAYS_AHEAD} days.` }
  }
  return withService(async (c): Promise<RescheduleResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    const sh = await lockedShift(c, s.userId, i.data.shiftId)
    if (!sh) return { ok: false, code: ErrorCode.NOT_FOUND, message: 'We could not find that walk.' }
    const blocked = changeBlock(sh, now)
    if (blocked) return { ok: false, code: ErrorCode.ILLEGAL_TRANSITION, message: blocked }
    if (new Date(sh.scheduled_start).getTime() === start.getTime()) return { ok: false, code: ErrorCode.INVALID_INPUT, message: 'That is the time the walk already has.' }
    const p = await prepare(c, sh)
    const visit = visitFor(p.place, sh.service_code, p.dogs, start, cfg)
    if (!visit) return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'We are still confirming your address, so the walk cannot move yet.' }

    // The booking lock: one change at a time runs the guard, as at checkout.
    await bookingLock(c)
    const ctx = withoutShift(await loadGuardContext(c, start, start), sh)
    const v = { ...visit, id: sh.id }
    if (!isBookable(v, ctx.openShifts, ctx.walkers, now, cfg)) {
      const { start: _s, ...base } = v
      return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'That time was just taken. Here are the nearest open times.', nearby: nearbyTimes(base, start, ctx, now, cfg) }
    }
    const q = await quoteFor(c, p, start, now, cfg)
    if (i.data.expectedDifferenceCents !== undefined && i.data.expectedDifferenceCents !== q.differenceCents) {
      return { ok: false, code: 'PRICE_CHANGED', message: 'The price for that time changed. Check the new amount.', quote: q }
    }

    // Money first: a charge that fails leaves the walk exactly as it was.
    let chargedCents = 0
    let creditCents = 0
    const description = `Moved ${serviceName(sh.service_code).toLowerCase()} to ${q.label}`
    if (q.differenceCents > 0) {
      const h = (await ownerHousehold(c, s.userId))!
      const order = (
        await c.query(`insert into public.orders (household_id, kind, amount_cents, status, description) values ($1, 'fee', $2, 'pending', $3) returning id`, [
          sh.household_id,
          q.differenceCents,
          description,
        ])
      ).rows[0].id as string
      const outcome = await payOrder(c, { orderId: order, householdId: sh.household_id, amountCents: q.differenceCents, useCredit: true, customerId: h.customerId, description, attempt: 1 })
      const lines: [string, number][] = []
      if (q.feeCents > 0) lines.push([`Change fee for the original time (${Math.round((q.feeCents / sh.customer_price_cents) * 100)}%)`, q.feeCents])
      if (q.newPriceCents !== q.oldPriceCents) lines.push(['Price difference for the new time', q.newPriceCents - q.oldPriceCents])
      for (const [label, cents] of lines) {
        await c.query(`insert into public.order_lines (order_id, shift_id, description, amount_cents) values ($1, $2, $3, $4)`, [order, sh.id, label, cents])
      }
      if (!outcome.ok) {
        await markFailed(c, order, outcome, now, null)
        await notifyPaymentFailed(c, { ownerId: s.userId, householdId: sh.household_id, orderId: order, amountCents: outcome.cardCents, message: outcome.message, attempt: 1 })
        return { ok: false, code: outcome.code === 'no_card' ? 'no_card' : ErrorCode.PAYMENT_FAILED, message: `${outcome.message} Your walk keeps its time.` }
      }
      await markPaid(c, order, outcome)
      await c.query(`select public.outbox($1, 'receipt', $2, now(), $3)`, [s.userId, { order_id: order, amount_cents: q.differenceCents }, `receipt:${order}`])
      chargedCents = q.differenceCents
    } else if (q.differenceCents < 0) {
      creditCents = -q.differenceCents
      await c.query(`select public.grant_credit($1, $2, 'reschedule_difference', $3, $4, $5, $6)`, [sh.household_id, creditCents, sh.id, sh.order_id, description, s.userId])
    }

    // E11 step 2: a claimed walk releases its walker with no penalty and re-posts with a fresh pay ramp.
    const releasedWalker = sh.state === 'claimed' && sh.walker_id != null
    if (releasedWalker) {
      const r = (await c.query(`select public.system_release_shift($1, 'rescheduled') as r`, [sh.id])).rows[0].r
      if (!r.ok) throw new Error(`release failed: ${r.message}`)
      // E10 step 3 applies to a fee kept on a claimed walk, so a late reschedule pays the walker the same bonus.
      await payWalkerBonus(c, sh, walkerCancelBonus(q.feeCents, cfg), now, cfg)
    }
    await c.query(
      `update public.shifts set scheduled_start = $2, customer_price_cents = $3, same_day = $4, holiday = $5, owner_fee_cents = owner_fee_cents + $6,
              admin_alerted_at = null, owner_noticed_at = null, reminder_24h_at = null, reminder_2h_at = null
        where id = $1`,
      [sh.id, start, q.newPriceCents, q.sameDay, q.holiday, q.feeCents],
    )
    await repriceShift(c, sh.id, now, cfg)
    await c.query(`insert into public.shift_events (shift_id, event, from_state, to_state, actor_id, actor_role, payload) values ($1, 'rescheduled', 'open', 'open', $2, 'owner', $3)`, [
      sh.id,
      s.userId,
      { from: new Date(sh.scheduled_start).toISOString(), to: start.toISOString(), fee_cents: q.feeCents, difference_cents: q.differenceCents, released_walker: sh.walker_id },
    ])
    await c.query(`select public.outbox($1, 'walk_rescheduled', $2, now(), $3)`, [s.userId, { shift_id: sh.id }, `walk_rescheduled:${sh.id}:${start.toISOString()}`])
    return { ok: true, start: start.toISOString(), feeCents: q.feeCents, differenceCents: q.differenceCents, chargedCents, creditCents, releasedWalker }
  })
}
