import 'server-only'
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import {
  BOOKING_LEAD_HOURS,
  ErrorCode,
  PLAN_MAX_PAUSE_WEEKS,
  addHours,
  addLocalDays,
  checkPlanSlots,
  err,
  firstWeekVisits,
  formatShortDate,
  isBookable,
  localDate,
  minEndAt,
  nextBillingMonday,
  nextChargeAt,
  ok,
  planStartInstant,
  previewCancel,
  previewPause,
  quoteVisit,
  visitStarts,
  weekEndSunday,
  weekStartMonday,
  zonedToUtc,
  type CancelPreview,
  type PausePreview,
  type PlanTermsState,
  type Quote,
  type Result,
} from '@opc/core'
import { startPlan as startPlanSchema } from '@opc/core/schemas'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, withUser, type Tx } from '@/lib/db'
import { checkVisitDogs, loadReadiness, type DogReadiness } from '@/lib/readiness'
import { quoteLines, serviceName, type QuoteLine } from '@/components/booking/quoteLines'
import {
  bookingLock,
  holidayDates,
  insertLines,
  insertShift,
  loadGuardContext,
  nearbyTimes,
  notifyPaymentFailed,
  notifyReceipt,
  visitFor,
  type HouseholdPlace,
} from './booking'
import { markFailed, markPaid, ownerHousehold, payOrder, type PayOutcome } from './payments'

/**
 * WP-2.8 recurring plans. A plan is 2 or more weekly visits with a 4-week minimum. Starting one charges the
 * first partial week (start date through Sunday) and creates that week's shifts; the Sunday job (E7) bills
 * each next week in advance. Pause and cancel follow the minimum term (planTerms in @opc/core).
 */

export const PLAN_START_WITHIN_DAYS = 28
const LIVE = `('active', 'paused', 'cancelling')`

// ---------- rows ----------

export type PlanRow = {
  id: string
  household_id: string
  status: PlanTermsState['status']
  started_at: Date
  min_end_at: Date
  paused_until: Date | null
  paused_reason: 'owner' | 'payment' | null
  cancelled_at: Date | null
  ends_at: Date | null
  paid_through: string
}

const PLAN_COLS = `id, household_id, status, started_at, min_end_at, paused_until, paused_reason, cancelled_at, ends_at, to_char(paid_through, 'YYYY-MM-DD') paid_through`

export function termsOf(p: PlanRow): PlanTermsState {
  return {
    status: p.status,
    startedAt: new Date(p.started_at),
    minEndAt: new Date(p.min_end_at),
    paidThrough: p.paid_through,
    pausedUntil: p.paused_until ? new Date(p.paused_until) : null,
    pausedReason: p.paused_reason,
    endsAt: p.ends_at ? new Date(p.ends_at) : null,
  }
}

export type PlanVisitRow = { id: string; serviceId: string; service: ServiceCode; weekday: number; startLocalTime: string; dogIds: string[]; active: boolean }

export async function planVisits(c: Tx, planId: string, activeOnly = true): Promise<PlanVisitRow[]> {
  const rows = (
    await c.query(
      `select v.id, v.service_id, s.code, v.weekday, to_char(v.start_local_time, 'HH24:MI') t, v.dog_ids, v.active
         from public.plan_visits v join public.services s on s.id = v.service_id
        where v.plan_id = $1 ${activeOnly ? 'and v.active' : ''} order by v.weekday, v.start_local_time`,
      [planId],
    )
  ).rows
  return rows.map((r) => ({ id: r.id, serviceId: r.service_id, service: r.code, weekday: r.weekday, startLocalTime: r.t, dogIds: r.dog_ids, active: r.active }))
}

export async function lockPlan(c: Tx, planId: string): Promise<PlanRow | null> {
  return ((await c.query(`select ${PLAN_COLS} from public.plans where id = $1 for update`, [planId])).rows[0] as PlanRow) ?? null
}

async function placeOf(c: Tx, householdId: string): Promise<HouseholdPlace> {
  const h = (await c.query(`select id, lat, lng, in_service_area, distance_miles_from_oakwood from public.households where id = $1`, [householdId])).rows[0]
  return {
    householdId: h.id,
    home: h.lat == null || h.lng == null ? null : { lat: h.lat, lng: h.lng },
    inServiceArea: h.in_service_area,
    distanceMiles: h.distance_miles_from_oakwood == null ? 0 : Number(h.distance_miles_from_oakwood),
  }
}

async function dogSizes(c: Tx, ids: readonly string[]): Promise<{ id: string; sizeClass: SizeClass | null }[]> {
  const rows = (await c.query(`select id, size_class from public.dogs where id = any($1)`, [ids])).rows
  return ids.map((id) => ({ id, sizeClass: (rows.find((r) => r.id === id)?.size_class as SizeClass | undefined) ?? null }))
}

// ---------- one week of visits ----------

export type WeekItem = { visit: PlanVisitRow; start: Date; quote: Quote; lines: QuoteLine[]; dogs: { id: string; sizeClass: SizeClass | null }[] }

/** Quotes every plan visit between two local dates, at plan prices, none sooner than `notBefore`. */
export async function quoteWeek(
  c: Tx,
  place: HouseholdPlace,
  visits: readonly PlanVisitRow[],
  from: string,
  to: string,
  notBefore: Date,
  now: Date,
  cfg: Config,
  endsAt: Date | null = null,
): Promise<Result<WeekItem[]>> {
  const holidays = await holidayDates(c, from, to)
  const items: WeekItem[] = []
  for (const v of visits) {
    const dogs = await dogSizes(c, v.dogIds)
    for (const start of visitStarts([v], from, to, cfg.timezone, notBefore)) {
      if (endsAt && start.getTime() >= endsAt.getTime()) continue
      const q = quoteVisit(
        { service: v.service, tier: 'recurring', forPlan: true, dogCount: v.dogIds.length, start, distanceMiles: place.distanceMiles, promotion: null, now, holidays },
        cfg,
      )
      if (!q.ok) return q
      items.push({ visit: v, start, quote: q.data, lines: quoteLines(q.data, { planPrice: true }), dogs })
    }
  }
  return ok(items.sort((a, b) => a.start.getTime() - b.start.getTime()))
}

export function weekTotal(items: readonly WeekItem[]) {
  return items.reduce((t, i) => t + i.quote.customerPriceCents, 0)
}

function linePrefix(i: WeekItem, tz: string) {
  return `${formatShortDate(i.start, tz)}: `
}

async function writeWeekLines(c: Tx, orderId: string, items: readonly WeekItem[], shiftIds: readonly (string | null)[], tz: string) {
  await c.query(`delete from public.order_lines where order_id = $1`, [orderId])
  for (const [n, i] of items.entries()) await insertLines(c, orderId, i.lines, shiftIds[n] ?? null, linePrefix(i, tz))
}

/** Opens the shifts for a paid week. */
export async function createWeekShifts(c: Tx, place: HouseholdPlace, orderId: string, items: readonly WeekItem[], now: Date, cfg: Config): Promise<string[]> {
  const ids: string[] = []
  for (const i of items) {
    ids.push(
      await insertShift(
        c,
        {
          householdId: place.householdId,
          orderId,
          planVisitId: i.visit.id,
          serviceId: i.visit.serviceId,
          service: i.visit.service,
          tier: 'recurring',
          start: i.start,
          dogs: i.dogs,
          quote: i.quote,
          distanceMiles: place.distanceMiles,
          note: null,
        },
        now,
        cfg,
      ),
    )
  }
  return ids
}

export function weekDescription(from: string, to: string, tz: string) {
  return `Walk plan, ${formatShortDate(zonedToUtc(from, '12:00', tz), tz)} to ${formatShortDate(zonedToUtc(to, '12:00', tz), tz)}`
}

export type ChargeWeekResult =
  | { kind: 'paid'; orderId: string; outcome: Extract<PayOutcome, { ok: true }>; shiftIds: string[]; amountCents: number }
  | { kind: 'failed'; orderId: string; outcome: Extract<PayOutcome, { ok: false }>; amountCents: number }

/** Charges an existing plan_week order for its items. On success the shifts open and the lines point at them. */
export async function chargeWeekOrder(
  c: Tx,
  a: { orderId: string; ownerId: string; place: HouseholdPlace; customerId: string | null; items: WeekItem[]; description: string; attempt: number; useCredit: boolean },
  now: Date,
  cfg: Config,
): Promise<ChargeWeekResult> {
  const amount = weekTotal(a.items)
  await c.query(`update public.orders set card_cents = 0, amount_cents = $2, surcharge_cents = $3 where id = $1`, [
    a.orderId,
    amount,
    a.items.reduce((t, i) => t + i.quote.surchargesCents, 0),
  ])
  const outcome = await payOrder(c, {
    orderId: a.orderId,
    householdId: a.place.householdId,
    amountCents: amount,
    useCredit: a.useCredit,
    customerId: a.customerId,
    description: a.description,
    attempt: a.attempt,
  })
  if (!outcome.ok) {
    await writeWeekLines(c, a.orderId, a.items, [], cfg.timezone)
    return { kind: 'failed', orderId: a.orderId, outcome, amountCents: amount }
  }
  const shiftIds = await createWeekShifts(c, a.place, a.orderId, a.items, now, cfg)
  await writeWeekLines(c, a.orderId, a.items, shiftIds, cfg.timezone)
  await markPaid(c, a.orderId, outcome)
  await notifyReceipt(c, a.ownerId, a.orderId, amount)
  return { kind: 'paid', orderId: a.orderId, outcome, shiftIds, amountCents: amount }
}

// ---------- plan builder (O-02 recurring) ----------

const planInput = startPlanSchema.extend({ useCredit: z.boolean().default(true) })
export type PlanInput = z.input<typeof planInput>

type Built = {
  ownerId: string
  place: HouseholdPlace
  customerId: string | null
  visits: (Omit<PlanVisitRow, 'id'> & { id: string; dogs: DogReadiness[] })[]
  startDate: string
}

async function buildPlan(c: Tx, ownerId: string, input: z.output<typeof planInput>, now: Date, cfg: Config): Promise<Result<Built>> {
  const slots = checkPlanSlots(input.visits.map((v) => ({ weekday: v.weekday, startLocalTime: v.startLocalTime, service: v.service })), cfg)
  if (!slots.ok) return slots
  const today = localDate(now, cfg.timezone)
  if (input.startDate < today || input.startDate > addLocalDays(today, PLAN_START_WITHIN_DAYS)) {
    return err(ErrorCode.INVALID_INPUT, `Start the plan in the next ${PLAN_START_WITHIN_DAYS} days.`)
  }
  for (const v of input.visits) {
    const [h, m] = v.startLocalTime.split(':').map(Number) as [number, number]
    if (h < 7 || h > 20 || (h === 20 && m > 0) || m % 30 !== 0) return err(ErrorCode.INVALID_INPUT, 'Pick visit times between 7:00 AM and 8:00 PM, on the half hour.')
  }
  const h = await ownerHousehold(c, ownerId)
  if (!h) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
  const readiness = (await loadReadiness(c, h.id))!
  const services = (await c.query(`select id, code from public.services where active`)).rows
  const visits: Built['visits'] = []
  for (const [n, v] of input.visits.entries()) {
    const dogs = checkVisitDogs(readiness, v.dogIds)
    if (!dogs.ok) return dogs
    const serviceId = services.find((s) => s.code === v.service)?.id as string | undefined
    if (!serviceId) return err(ErrorCode.INVALID_INPUT, 'That service is not offered right now.')
    visits.push({ id: `new-${n}`, serviceId, service: v.service, weekday: v.weekday, startLocalTime: v.startLocalTime, dogIds: dogs.data.map((d) => d.id), active: true, dogs: dogs.data })
  }
  return ok({ ownerId, place: await placeOf(c, h.id), customerId: h.customerId, visits, startDate: input.startDate })
}

export type PlanConflict = { start: string; nearby: string[] }

/** G1 for every visit of the first 4 weeks against walkers and the open shifts of today. */
async function planConflicts(c: Tx, b: Built, now: Date, cfg: Config): Promise<PlanConflict[]> {
  const notBefore = addHours(now, BOOKING_LEAD_HOURS)
  const to = addLocalDays(b.startDate, cfg.recurring.minWeeks * 7 - 1)
  const from = zonedToUtc(b.startDate, '00:00', cfg.timezone)
  const ctx = await loadGuardContext(c, from, zonedToUtc(to, '23:59', cfg.timezone))
  const out: PlanConflict[] = []
  for (const v of b.visits) {
    for (const start of visitStarts([v], b.startDate, to, cfg.timezone, notBefore)) {
      const visit = visitFor(b.place, v.service, v.dogs, start, cfg)
      if (!visit) return [{ start: start.toISOString(), nearby: [] }]
      if (!isBookable(visit, ctx.openShifts, ctx.walkers, now, cfg)) {
        const { start: _s, ...base } = visit
        out.push({ start: start.toISOString(), nearby: nearbyTimes(base, start, ctx, now, cfg) })
      }
    }
  }
  return out.sort((a, b2) => a.start.localeCompare(b2.start))
}

export type PlanPreview = {
  startDate: string
  firstWeek: { from: string; to: string; visits: { start: string; service: string; lines: QuoteLine[]; cents: number }[]; totalCents: number }
  weeklyCents: number
  minEndOn: string
  firstSundayChargeOn: string
  conflicts: PlanConflict[]
  creditBalanceCents: number
}

async function previewFor(c: Tx, b: Built, now: Date, cfg: Config): Promise<Result<PlanPreview & { items: WeekItem[] }>> {
  const tz = cfg.timezone
  const fw = firstWeekVisits(b.visits, b.startDate, now, tz)
  const items = await quoteWeek(c, b.place, b.visits, fw.from, fw.to, addHours(now, BOOKING_LEAD_HOURS), now, cfg)
  if (!items.ok) return items
  const monday = addLocalDays(fw.to, 1)
  const full = await quoteWeek(c, b.place, b.visits, monday, addLocalDays(monday, 6), new Date(0), now, cfg)
  if (!full.ok) return full
  const startedAt = planStartInstant(b.startDate, tz)
  const bal = Number((await c.query(`select public.credit_balance($1) b`, [b.place.householdId])).rows[0].b)
  return ok({
    startDate: b.startDate,
    firstWeek: {
      from: fw.from,
      to: fw.to,
      visits: items.data.map((i) => ({ start: i.start.toISOString(), service: serviceName(i.visit.service), lines: i.lines, cents: i.quote.customerPriceCents })),
      totalCents: weekTotal(items.data),
    },
    weeklyCents: full.data.reduce((t, i) => t + i.quote.customerPriceCents - i.quote.holidayCents, 0),
    minEndOn: localDate(new Date(minEndAt(startedAt, cfg).getTime() - 1), tz),
    firstSundayChargeOn: fw.to,
    conflicts: await planConflicts(c, b, now, cfg),
    creditBalanceCents: bal,
    items: items.data,
  })
}

export async function previewPlan(s: Session, raw: unknown, now = new Date()): Promise<Result<PlanPreview>> {
  const i = planInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, i.error.issues.some((x) => x.path[0] === 'visits') ? 'A plan needs 2 or more visits a week.' : 'Check the plan details.')
  const cfg = await getConfig()
  // Service role: the walker guard reads every walker's availability and every open shift (G1).
  return withService(async (c) => {
    const b = await buildPlan(c, s.userId, i.data, now, cfg)
    if (!b.ok) return b
    const p = await previewFor(c, b.data, now, cfg)
    if (!p.ok) return p
    const { items: _items, ...rest } = p.data
    return ok(rest)
  })
}

export type StartPlanResult =
  | { ok: true; planId: string; orderId: string | null; chargedCents: number; creditCents: number; shiftIds: string[] }
  | { ok: false; code: string; message: string; conflicts?: PlanConflict[]; orderId?: string }

export async function startPlan(s: Session, raw: unknown, now = new Date()): Promise<StartPlanResult> {
  const i = planInput.safeParse(raw)
  if (!i.success) {
    const fewer = i.error.issues.some((x) => x.path[0] === 'visits' && x.code === 'too_small')
    return { ok: false, code: ErrorCode.INVALID_INPUT, message: fewer ? 'A plan needs 2 or more visits a week.' : 'Check the plan details.' }
  }
  const cfg = await getConfig()
  const tz = cfg.timezone
  // Service role: starting a plan writes plans, orders, ledger rows and shifts, which owners only read.
  // The household comes from the session and every check runs before the charge.
  return withService(async (c): Promise<StartPlanResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    const b = await buildPlan(c, s.userId, i.data, now, cfg)
    if (!b.ok) return b
    const built = b.data
    if (!built.place.home) return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'We are still confirming your address. Plans open once it is checked.' }
    const live = await c.query(`select 1 from public.plans where household_id = $1 and status in ${LIVE} for update`, [built.place.householdId])
    if (live.rowCount) return { ok: false, code: ErrorCode.ILLEGAL_TRANSITION, message: 'You already have a plan. Change it on the plans page.' }

    await bookingLock(c)
    const preview = await previewFor(c, built, now, cfg)
    if (!preview.ok) return preview
    if (preview.data.conflicts.length) {
      return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'No walker is free for some of these visits. Try the nearby times.', conflicts: preview.data.conflicts }
    }
    const items = preview.data.items
    const fw = preview.data.firstWeek
    let orderId: string | null = null
    let paid: Extract<ChargeWeekResult, { kind: 'paid' }> | null = null
    if (items.length) {
      const amount = weekTotal(items)
      orderId = (
        await c.query(
          `insert into public.orders (household_id, kind, period_start, amount_cents, surcharge_cents, status, description)
           values ($1, 'plan_week', $2, $3, $4, 'pending', $5) returning id`,
          [built.place.householdId, weekStartMonday(fw.from), amount, items.reduce((t, x) => t + x.quote.surchargesCents, 0), weekDescription(fw.from, fw.to, tz)],
        )
      ).rows[0].id as string
      // The plan does not exist until the first week is paid, so its visits get ids only after the charge.
      const charge = await payOrder(c, {
        orderId,
        householdId: built.place.householdId,
        amountCents: amount,
        useCredit: i.data.useCredit,
        customerId: built.customerId,
        description: weekDescription(fw.from, fw.to, tz),
        attempt: 1,
      })
      if (!charge.ok) {
        await writeWeekLines(c, orderId, items, [], tz)
        await markFailed(c, orderId, charge, now, null)
        await notifyPaymentFailed(c, { ownerId: s.userId, householdId: built.place.householdId, orderId, amountCents: charge.cardCents, message: charge.message, attempt: 1 })
        return { ok: false, code: charge.code === 'no_card' ? 'no_card' : ErrorCode.PAYMENT_FAILED, message: charge.message, orderId }
      }
      paid = { kind: 'paid', orderId, outcome: charge, shiftIds: [], amountCents: weekTotal(items) }
    }

    const startedAt = planStartInstant(built.startDate, tz)
    const planId = (
      await c.query(
        `insert into public.plans (household_id, status, started_at, min_end_at, paid_through) values ($1, 'active', $2, $3, $4) returning id`,
        [built.place.householdId, startedAt, minEndAt(startedAt, cfg), weekEndSunday(built.startDate)],
      )
    ).rows[0].id as string
    const ids = new Map<string, string>()
    for (const v of built.visits) {
      const id = (
        await c.query(`insert into public.plan_visits (plan_id, service_id, weekday, start_local_time, dog_ids) values ($1, $2, $3, $4, $5) returning id`, [
          planId,
          v.serviceId,
          v.weekday,
          v.startLocalTime,
          v.dogIds,
        ])
      ).rows[0].id as string
      ids.set(v.id, id)
    }
    let shiftIds: string[] = []
    if (paid && orderId) {
      const real = items.map((x) => ({ ...x, visit: { ...x.visit, id: ids.get(x.visit.id)! } }))
      await c.query(`update public.orders set plan_id = $2 where id = $1`, [orderId, planId])
      shiftIds = await createWeekShifts(c, built.place, orderId, real, now, cfg)
      await writeWeekLines(c, orderId, real, shiftIds, tz)
      await markPaid(c, orderId, paid.outcome)
      await notifyReceipt(c, s.userId, orderId, paid.amountCents)
    }
    return { ok: true, planId, orderId, chargedCents: paid?.outcome.cardCents ?? 0, creditCents: paid?.outcome.appliedCents ?? 0, shiftIds }
  })
}

// ---------- pause and cancel (P-07) ----------

const pauseInput = z.object({ planId: z.string().uuid(), weeks: z.number().int().min(1).max(PLAN_MAX_PAUSE_WEEKS) })
const cancelInput = z.object({ planId: z.string().uuid() })

async function ownedPlan(c: Tx, ownerId: string, planId: string): Promise<PlanRow | null> {
  const h = await ownerHousehold(c, ownerId)
  if (!h) return null
  const p = await lockPlan(c, planId)
  return p && p.household_id === h.id ? p : null
}

export async function previewPlanPause(s: Session, raw: unknown): Promise<Result<PausePreview>> {
  const i = pauseInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, `Pause for 1 to ${PLAN_MAX_PAUSE_WEEKS} weeks.`)
  const cfg = await getConfig()
  return withUser(s.userId, async (c) => {
    const p = (await c.query(`select ${PLAN_COLS} from public.plans where id = $1`, [i.data.planId])).rows[0] as PlanRow | undefined
    if (!p) return err(ErrorCode.NOT_FOUND, 'We could not find that plan.')
    return previewPause(termsOf(p), i.data.weeks, cfg.timezone)
  })
}

export async function pausePlan(s: Session, raw: unknown): Promise<Result<PausePreview>> {
  const i = pauseInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, `Pause for 1 to ${PLAN_MAX_PAUSE_WEEKS} weeks.`)
  const cfg = await getConfig()
  // Service role: plans are server-written; ownership is checked against the session's household.
  return withService(async (c) => {
    const p = await ownedPlan(c, s.userId, i.data.planId)
    if (!p) return err(ErrorCode.NOT_FOUND, 'We could not find that plan.')
    const pv = previewPause(termsOf(p), i.data.weeks, cfg.timezone)
    if (!pv.ok) return err(pv.code, p.status === 'paused' ? 'This plan is already paused.' : 'Only an active plan can be paused.')
    await c.query(`update public.plans set status = 'paused', paused_reason = 'owner', paused_until = $2, min_end_at = $3 where id = $1`, [p.id, pv.data.pausedUntil, pv.data.minEndAt])
    await c.query(`select public.outbox($1, 'plan_paused', $2, now(), $3)`, [
      s.userId,
      { plan_id: p.id, reason: 'owner', resume_on: pv.data.resumeOn },
      `plan_paused:${p.id}:${pv.data.pauseFrom}`,
    ])
    return pv
  })
}

export async function previewPlanCancel(s: Session, raw: unknown, now = new Date()): Promise<Result<CancelPreview>> {
  const i = cancelInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'We could not find that plan.')
  const cfg = await getConfig()
  return withUser(s.userId, async (c) => {
    const p = (await c.query(`select ${PLAN_COLS} from public.plans where id = $1`, [i.data.planId])).rows[0] as PlanRow | undefined
    if (!p) return err(ErrorCode.NOT_FOUND, 'We could not find that plan.')
    return previewCancel(termsOf(p), await planVisits(c, p.id), now, cfg.timezone)
  })
}

export async function cancelPlan(s: Session, raw: unknown, now = new Date()): Promise<Result<CancelPreview>> {
  const i = cancelInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'We could not find that plan.')
  const cfg = await getConfig()
  // Service role: plans are server-written; ownership is checked against the session's household.
  return withService(async (c) => {
    const p = await ownedPlan(c, s.userId, i.data.planId)
    if (!p) return err(ErrorCode.NOT_FOUND, 'We could not find that plan.')
    const pv = previewCancel(termsOf(p), await planVisits(c, p.id), now, cfg.timezone)
    if (!pv.ok) return err(pv.code, 'This plan is already ending.')
    await c.query(`update public.plans set status = 'cancelling', cancelled_at = $2, ends_at = $3 where id = $1`, [p.id, now, pv.data.endsAt])
    const endOn = localDate(new Date(pv.data.endsAt.getTime() - 1), cfg.timezone)
    await c.query(`select public.outbox($1, 'plan_cancelling', $2, now(), $3)`, [
      s.userId,
      { plan_id: p.id, end_on: endOn, end: formatShortDate(zonedToUtc(endOn, '12:00', cfg.timezone), cfg.timezone) },
      `plan_cancelling:${p.id}`,
    ])
    return pv
  })
}

// ---------- O-07 ----------

export type PlanSummary = {
  id: string
  status: PlanTermsState['status']
  pausedReason: 'owner' | 'payment' | null
  startedOn: string
  minEndOn: string
  inMinimumTerm: boolean
  paidThrough: string
  pausedUntilOn: string | null
  endsOn: string | null
  nextChargeOn: string | null
  weeklyCents: number
  visits: { id: string; weekday: number; startLocalTime: string; service: string; dogNames: string[] }[]
  upcoming: { id: string; start: string; state: string; dogNames: string[] }[]
}

const dayBefore = (d: Date, tz: string) => localDate(new Date(d.getTime() - 1), tz)

export async function loadPlans(s: Session, now = new Date()): Promise<PlanSummary[]> {
  const cfg = await getConfig()
  const tz = cfg.timezone
  return withUser(s.userId, async (c) => {
    const rows = (await c.query(`select ${PLAN_COLS} from public.plans order by (status = 'ended'), started_at desc`)).rows as PlanRow[]
    const out: PlanSummary[] = []
    for (const p of rows) {
      const visits = await planVisits(c, p.id)
      const names = (await c.query(`select id, name from public.dogs where household_id = $1`, [p.household_id])).rows
      const nameOf = (ids: string[]) => ids.map((id) => names.find((n) => n.id === id)?.name ?? 'Your dog')
      const upcoming = (
        await c.query(
          `select s.id, s.scheduled_start, s.state, s.dog_ids from public.shifts s join public.plan_visits v on v.id = s.plan_visit_id
            where v.plan_id = $1 and s.scheduled_start > $2 and s.state not in ('cancelled') order by s.scheduled_start limit 8`,
          [p.id, now],
        )
      ).rows
      const t = termsOf(p)
      const place = await placeOf(c, p.household_id)
      const monday = nextBillingMonday(p.paid_through)
      const full = await quoteWeek(c, place, visits, monday, addLocalDays(monday, 6), new Date(0), now, cfg)
      out.push({
        id: p.id,
        status: p.status,
        pausedReason: p.paused_reason,
        startedOn: localDate(t.startedAt, tz),
        minEndOn: dayBefore(t.minEndAt, tz),
        inMinimumTerm: now < t.minEndAt,
        paidThrough: p.paid_through,
        pausedUntilOn: t.pausedUntil ? localDate(t.pausedUntil, tz) : null,
        endsOn: t.endsAt ? dayBefore(t.endsAt, tz) : null,
        nextChargeOn:
          p.status === 'ended' || (p.status === 'paused' && p.paused_reason === 'payment') || (t.endsAt && zonedToUtc(monday, '00:00', tz) >= t.endsAt)
            ? null
            : localDate(nextChargeAt(t.pausedUntil && p.status === 'paused' ? addLocalDays(localDate(t.pausedUntil, tz), -1) : p.paid_through, tz), tz),
        weeklyCents: full.ok ? full.data.reduce((sum, x) => sum + x.quote.customerPriceCents - x.quote.holidayCents, 0) : 0,
        visits: visits.map((v) => ({ id: v.id, weekday: v.weekday, startLocalTime: v.startLocalTime, service: serviceName(v.service), dogNames: nameOf(v.dogIds) })),
        upcoming: upcoming.map((u) => ({ id: u.id, start: new Date(u.scheduled_start).toISOString(), state: u.state, dogNames: nameOf(u.dog_ids) })),
      })
    }
    return out
  })
}
