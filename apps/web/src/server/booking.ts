import 'server-only'
import { readExternalBusy } from './calendar'
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import {
  BOOKING_LEAD_HOURS,
  ErrorCode,
  addHours,
  addedTravelMinutes,
  addLocalDays,
  checkoutPromotion,
  err,
  formatClock,
  formatShortDate,
  hoursUntil,
  isBookable,
  localDate,
  localTime,
  ok,
  postedPay,
  quoteVisit,
  sizeRank,
  zonedToUtc,
  type Promotion,
  type Quote,
  type Result,
  type Visit,
  type WalkerCandidate,
} from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, withUser, type Tx } from '@/lib/db'
import { checkVisitDogs, loadReadiness, type DogReadiness, type Readiness } from '@/lib/readiness'
import { quoteLines, serviceName, type QuoteLine } from '@/components/booking/quoteLines'
import { markFailed, markPaid, ownerHousehold, payOrder, type PayOutcome } from './payments'

/**
 * WP-2.7 one-off booking and the G1 booking guard, shared with plans (WP-2.8) and the Sunday job.
 * Offered times come from the guard; checkout re-runs it under the booking lock inside the payment
 * transaction, so a time taken a moment ago is refused with no charge.
 */

export const FIRST_SLOT = '07:00'
export const LAST_SLOT = '20:00'
export const SLOT_STEP_MIN = 30
export const BOOK_DAYS_AHEAD = 60
const DAY_MS = 86_400_000

// ---------- G1 guard context ----------

/** blackoutDates: local dates (YYYY-MM-DD) an admin closed on D-14; they offer no bookable times. */
/** holds: active weather holds in range; `households` is null for an area-wide hold, else the households in its ZIP codes. */
export type WeatherHoldWindow = { start: Date; end: Date; households: ReadonlySet<string> | null }
export type GuardContext = { walkers: WalkerCandidate[]; openShifts: Visit[]; blackoutDates?: ReadonlySet<string>; holds?: WeatherHoldWindow[] }

/** True when an active weather hold covers this household at this start (G3): no bookable times are offered. */
export function inHold(ctx: GuardContext, householdId: string | undefined, start: Date): boolean {
  return (ctx.holds ?? []).some(
    (h) => start.getTime() >= h.start.getTime() && start.getTime() < h.end.getTime() && (h.households === null || (householdId != null && h.households.has(householdId))),
  )
}

/**
 * Walkers who could take visits and the open shifts that already need them, around a time range.
 * Runs under the service role: the guard must see every household's open shifts and every walker's
 * availability, and owners never see which walkers are free (G1).
 */
export async function loadGuardContext(c: Tx, from: Date, to: Date): Promise<GuardContext> {
  const lo = new Date(from.getTime() - DAY_MS)
  const hi = new Date(to.getTime() + DAY_MS)
  const rows = (
    await c.query(
      `select p.id, w.home_lat, w.home_lng, w.max_dogs, w.max_size_class, w.paused,
              r.walker_id as rule_walker, r.enabled, r.service_codes, r.min_rate_cents_per_hr, r.max_distance_miles,
              r.max_dogs as rule_max_dogs, r.max_size_class as rule_max_size, r.only_within_availability, r.earliest_hours_ahead, r.max_shifts_per_day
         from public.profiles p
         join public.walker_profiles w on w.user_id = p.id
         left join public.auto_book_rules r on r.walker_id = p.id
        where public.is_walker_account(p.id) and public.walker_claim_block(p.id) is null
        order by p.id`,
    )
  ).rows
  const ids = rows.map((r) => r.id as string)
  const avail = ids.length
    ? (await c.query(`select walker_id, weekday, to_char(start_local_time, 'HH24:MI') s, to_char(end_local_time, 'HH24:MI') e from public.availability where walker_id = any($1)`, [ids])).rows
    : []
  const blocks = ids.length ? (await c.query(`select walker_id, household_id from public.household_walker_blocks where walker_id = any($1)`, [ids])).rows : []
  const claimed = ids.length
    ? (
        await c.query(
          `select s.walker_id, s.scheduled_start, s.duration_min, h.lat, h.lng from public.shifts s
             left join public.households h on h.id = s.household_id
            where s.walker_id = any($1) and s.state in ('claimed', 'arrived', 'walking', 'dropping_off') and s.scheduled_start between $2 and $3`,
          [ids, lo, hi],
        )
      ).rows
    : []
  const busy = await readExternalBusy(c, ids, lo, hi)
  const walkers: WalkerCandidate[] = rows.map((r) => ({
    id: r.id,
    status: 'active',
    approved: true,
    agreementCurrent: true,
    trainingCurrent: true,
    paused: r.paused,
    home: r.home_lat == null || r.home_lng == null ? null : { lat: r.home_lat, lng: r.home_lng },
    maxDogs: r.max_dogs,
    maxSizeClass: r.max_size_class as SizeClass,
    availability: avail.filter((a) => a.walker_id === r.id).map((a) => ({ weekday: a.weekday, start: a.s, end: a.e })),
    blockedHouseholdIds: blocks.filter((b) => b.walker_id === r.id).map((b) => b.household_id),
    claimed: claimed
      .filter((x) => x.walker_id === r.id)
      .map((x) => ({
        start: new Date(x.scheduled_start),
        end: new Date(new Date(x.scheduled_start).getTime() + x.duration_min * 60_000),
        home: x.lat == null || x.lng == null ? null : { lat: x.lat as number, lng: x.lng as number },
      }))
      // Busy times from the walker's own calendar block booking like a held visit (with the flat buffer).
      .concat((busy[r.id] ?? []).map((b) => ({ ...b, home: null }))),
    rule: r.rule_walker
      ? {
          enabled: r.enabled,
          serviceCodes: r.service_codes,
          minRateCentsPerHr: r.min_rate_cents_per_hr,
          maxDistanceMiles: Number(r.max_distance_miles),
          maxDogs: r.rule_max_dogs,
          maxSizeClass: r.rule_max_size,
          onlyWithinAvailability: r.only_within_availability,
          earliestHoursAhead: Number(r.earliest_hours_ahead),
          maxShiftsPerDay: r.max_shifts_per_day,
        }
      : null,
  }))
  const open = (
    await c.query(
      `select s.id, s.household_id, sv.code, s.scheduled_start, s.duration_min, s.dog_count, s.max_size_class, h.lat, h.lng, h.in_service_area
         from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
        where s.state = 'open' and s.scheduled_start between $1 and $2 and h.lat is not null and h.lng is not null`,
      [lo, hi],
    )
  ).rows
  const openShifts: Visit[] = open.map((s) => ({
    id: s.id,
    householdId: s.household_id,
    service: s.code,
    start: new Date(s.scheduled_start),
    durationMin: s.duration_min,
    dogCount: s.dog_count,
    maxSizeClass: s.max_size_class,
    home: { lat: s.lat, lng: s.lng },
    inServiceArea: s.in_service_area,
  }))
  const blackouts = (
    await c.query(
      `select to_char(date, 'YYYY-MM-DD') d from public.blackout_dates
        where date between ($1::timestamptz at time zone 'America/New_York')::date and ($2::timestamptz at time zone 'America/New_York')::date`,
      [lo, hi],
    )
  ).rows.map((r) => r.d as string)
  const holdRows = (
    await c.query(
      `select w.starts_at, w.ends_at, w.zips is null as area_wide,
              coalesce((select array_agg(h.id) from public.households h where w.zips is not null and h.zip = any (w.zips)), '{}') as households
         from public.weather_holds w
        where w.lifted_at is null and w.ends_at > $1 and w.starts_at <= $2`,
      [lo, hi],
    )
  ).rows
  const holds: WeatherHoldWindow[] = holdRows.map((r) => ({
    start: new Date(r.starts_at),
    end: new Date(r.ends_at),
    households: r.area_wide ? null : new Set<string>(r.households as string[]),
  }))
  return { walkers, openShifts, blackoutDates: new Set(blackouts), holds }
}

export type HouseholdPlace = { householdId: string; home: { lat: number; lng: number } | null; inServiceArea: boolean; distanceMiles: number }

export function visitFor(place: HouseholdPlace, service: ServiceCode, dogs: readonly { sizeClass: SizeClass | null }[], start: Date, cfg: Config): Visit | null {
  if (!place.home) return null
  const sizes = dogs.map((d) => d.sizeClass ?? 'giant')
  const maxSizeClass = sizes.reduce<SizeClass>((m, s) => (sizeRank(s) > sizeRank(m) ? s : m), 'small')
  return {
    householdId: place.householdId,
    service,
    start,
    durationMin: cfg.prices[service].minutes,
    dogCount: dogs.length,
    maxSizeClass,
    home: place.home,
    inServiceArea: place.inServiceArea,
  }
}

export async function householdPlace(c: Tx, householdId: string): Promise<HouseholdPlace> {
  const h = (await c.query(`select id, lat, lng, in_service_area, distance_miles_from_oakwood from public.households where id = $1`, [householdId])).rows[0]
  return {
    householdId: h.id,
    home: h.lat == null || h.lng == null ? null : { lat: h.lat, lng: h.lng },
    inServiceArea: h.in_service_area,
    distanceMiles: h.distance_miles_from_oakwood == null ? 0 : Number(h.distance_miles_from_oakwood),
  }
}

export async function holidayDates(c: Tx, from: string, to: string): Promise<string[]> {
  return (await c.query(`select to_char(date, 'YYYY-MM-DD') d from public.holidays where date between $1 and $2`, [from, to])).rows.map((r) => r.d)
}

// ---------- offered times (G-10) ----------

export type Slot = { value: string; label: string; start: string; available: boolean; sameDay: boolean; reason?: string; bestFit?: boolean }

const timesInput = z.object({
  service: z.enum(['walk30', 'walk60', 'checkin15']),
  dogIds: z.array(z.string().uuid()).min(1).max(4),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

/** Candidate start times on a local date, every half hour from 7:00 to 20:00. */
export function candidateStarts(date: string, tz: string): Date[] {
  const out: Date[] = []
  const first = zonedToUtc(date, FIRST_SLOT, tz).getTime()
  const last = zonedToUtc(date, LAST_SLOT, tz).getTime()
  for (let t = first; t <= last; t += SLOT_STEP_MIN * 60_000) out.push(new Date(t))
  return out
}

export function earliestBookable(now: Date): Date {
  return addHours(now, BOOKING_LEAD_HOURS)
}

/** Slots for one day: past times are left out; too soon and no-walker times stay visible and say why. */
export function slotsFor(visitBase: Omit<Visit, 'start'> | null, date: string, ctx: GuardContext, now: Date, cfg: Config): Slot[] {
  const tz = cfg.timezone
  const minStart = earliestBookable(now)
  const slots: Slot[] = candidateStarts(date, tz)
    .filter((s) => s.getTime() > now.getTime())
    .map((start) => {
      const value = localTime(start, tz)
      const sameDay = hoursUntil(start, now) < cfg.surcharges.sameDayHours
      const base = { value, label: formatClock(start, tz), start: start.toISOString(), sameDay }
      if (start.getTime() < minStart.getTime()) return { ...base, available: false, reason: `Book at least ${BOOKING_LEAD_HOURS} hours ahead.` }
      if (ctx.blackoutDates?.has(date)) return { ...base, available: false, reason: 'We are closed that day. Try another day.' }
      if (inHold(ctx, visitBase?.householdId, start)) return { ...base, available: false, reason: 'Walks are paused for the weather then. Try another time.' }
      if (!visitBase || !isBookable({ ...visitBase, start }, ctx.openShifts, ctx.walkers, now, cfg)) {
        return { ...base, available: false, reason: 'No walker is free then. Try another time.' }
      }
      return { ...base, available: true }
    })
  return markBestFit(slots, visitBase, ctx)
}

/** Most slots a day gets the "Best fit" tag. */
const MAX_BEST_FIT = 3

/**
 * Times that sit right next to a visit a walker already has that day, nearby, so booking them adds little
 * or no driving. Owners see them tagged "Best fit"; nothing about the walker or other homes is revealed.
 */
export function markBestFit(slots: Slot[], visitBase: Omit<Visit, 'start'> | null, ctx: GuardContext): Slot[] {
  if (!visitBase?.home) return slots
  const home = visitBase.home
  const scored = slots
    .map((s, i) => {
      if (!s.available) return null
      const start = new Date(s.start)
      const visit = { id: 'new', start, durationMin: visitBase.durationMin, home, label: '' }
      let best = Infinity
      for (const w of ctx.walkers) {
        const day = w.claimed.filter((c) => c.home && Math.abs(c.start.getTime() - start.getTime()) < 3 * 3_600_000)
        // Only a visit that ends shortly before, or starts shortly after, makes a pair worth suggesting.
        const adjacent = day.some((c) => {
          const gapAfter = (start.getTime() - c.end.getTime()) / 60_000
          const gapBefore = (c.start.getTime() - (start.getTime() + visitBase.durationMin * 60_000)) / 60_000
          return (gapAfter >= 0 && gapAfter <= 45) || (gapBefore >= 0 && gapBefore <= 45)
        })
        if (!adjacent) continue
        const stops = day.map((c, k) => ({ id: `c${k}`, start: c.start, durationMin: Math.round((c.end.getTime() - c.start.getTime()) / 60_000), home: c.home!, label: '' }))
        best = Math.min(best, addedTravelMinutes(null, stops, visit))
      }
      return best <= 8 ? { i, best } : null
    })
    .filter((x): x is { i: number; best: number } => x != null)
    .sort((a, b) => a.best - b.best || a.i - b.i)
    .slice(0, MAX_BEST_FIT)
  const pick = new Set(scored.map((x) => x.i))
  return slots.map((s, i) => (pick.has(i) ? { ...s, bestFit: true } : s))
}

export type TimesResult = { slots: Slot[]; blocked: string | null }

export async function offeredTimes(s: Session, raw: unknown, now = new Date()): Promise<Result<TimesResult>> {
  const p = timesInput.safeParse(raw)
  if (!p.success) return err(ErrorCode.INVALID_INPUT, 'Choose a service, your dogs and a day.')
  const cfg = await getConfig()
  const today = localDate(now, cfg.timezone)
  if (p.data.date < today || p.data.date > addLocalDays(today, BOOK_DAYS_AHEAD)) return err(ErrorCode.INVALID_INPUT, `Pick a day in the next ${BOOK_DAYS_AHEAD} days.`)
  const mine = await withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return null
    return { r: (await loadReadiness(c, h.id))!, place: await householdPlace(c, h.id) }
  })
  if (!mine) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
  const dogs = checkVisitDogs(mine.r, p.data.dogIds)
  if (!dogs.ok) return dogs
  const dayStart = zonedToUtc(p.data.date, '00:00', cfg.timezone)
  const ctx = await withService((c) => loadGuardContext(c, dayStart, new Date(dayStart.getTime() + DAY_MS)))
  const probe = visitFor(mine.place, p.data.service, dogs.data, dayStart, cfg)
  const base = probe ? (({ start: _s, ...rest }) => rest)(probe) : null
  return ok({
    slots: slotsFor(base, p.data.date, ctx, now, cfg),
    blocked: mine.place.home ? null : 'We are still confirming your address on the map. We will open booking as soon as it is checked.',
  })
}

/** Up to `n` offered times nearest to `around` on its day and the next, for no_walker_available. */
export function nearbyTimes(base: Omit<Visit, 'start'>, around: Date, ctx: GuardContext, now: Date, cfg: Config, n = 3): string[] {
  const day = localDate(around, cfg.timezone)
  const all = [...slotsFor(base, day, ctx, now, cfg), ...slotsFor(base, addLocalDays(day, 1), ctx, now, cfg)].filter((x) => x.available)
  return all
    .sort((a, b) => Math.abs(new Date(a.start).getTime() - around.getTime()) - Math.abs(new Date(b.start).getTime() - around.getTime()))
    .slice(0, n)
    .map((x) => x.start)
    .sort()
}

// ---------- promotions ----------

async function findPromotion(c: Tx, code: string | undefined, serviceId: string, tier: 'one_off' | 'recurring', householdId: string, now: Date) {
  if (!code) return ok(null)
  const row = (await c.query(`select * from public.promotions where lower(code) = lower($1)`, [code.trim()])).rows[0]
  const isNew = !(await c.query(`select 1 from public.orders where household_id = $1 and status in ('paid', 'refunded', 'partially_refunded') limit 1`, [householdId])).rowCount
  const r = checkoutPromotion(
    row
      ? {
          id: row.id,
          kind: row.kind,
          value: row.value,
          serviceIds: row.service_ids ?? [],
          tiers: row.tiers ?? [],
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          maxRedemptions: row.max_redemptions,
          redeemedCount: row.redeemed_count,
          newCustomersOnly: row.new_customers_only,
          active: row.active,
        }
      : null,
    { serviceId, tier, now, isNewCustomer: isNew },
  )
  return r.ok ? ok({ ...r.data, code: row.code as string }) : r
}

// ---------- quote (G-03) ----------

const quoteInput = z.object({
  service: z.enum(['walk30', 'walk60', 'checkin15']),
  dogIds: z.array(z.string().uuid()).min(1).max(4),
  start: z.string().datetime(),
  promotionCode: z.string().trim().max(40).optional().transform((v) => v || undefined),
})

export type BookingQuote = {
  quote: Quote
  lines: QuoteLine[]
  promotion: { id: string; code: string } | null
  promotionError: string | null
  creditBalanceCents: number
  dogs: DogReadiness[]
}

export type Prepared = { readiness: Readiness; place: HouseholdPlace; dogs: DogReadiness[]; serviceId: string; customerId: string | null; ownerId: string }

export async function prepare(c: Tx, ownerId: string, service: ServiceCode, dogIds: string[]): Promise<Result<Prepared>> {
  const h = await ownerHousehold(c, ownerId)
  if (!h) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
  const readiness = (await loadReadiness(c, h.id))!
  const dogs = checkVisitDogs(readiness, dogIds)
  if (!dogs.ok) return dogs
  const serviceId = (await c.query(`select id from public.services where code = $1 and active`, [service])).rows[0]?.id as string | undefined
  if (!serviceId) return err(ErrorCode.INVALID_INPUT, 'That service is not offered right now.')
  return ok({ readiness, place: await householdPlace(c, h.id), dogs: dogs.data, serviceId, customerId: h.customerId, ownerId })
}

type Priced = { quote: Quote; lines: QuoteLine[]; promotion: { id: string; code: string } | null; promotionError: string | null }

/**
 * The one place a one-off visit is priced: holidays, the promotion code and quoteVisit (G-03).
 * Merge seam: the lead repoints this to quoteForHousehold(...) in server/adminQuote.ts, which reads
 * live holidays and promotions. Callers only see Priced, so nothing else changes.
 */
export async function priceOneOff(c: Tx, p: Prepared, service: ServiceCode, start: Date, promotionCode: string | undefined, now: Date, cfg: Config): Promise<Result<Priced>> {
  const day = localDate(start, cfg.timezone)
  const holidays = await holidayDates(c, day, day)
  const promo = await findPromotion(c, promotionCode, p.serviceId, 'one_off', p.place.householdId, now)
  const promotion: Promotion | null = promo.ok ? (promo.data?.promotion ?? null) : null
  const q = quoteVisit({ service, tier: 'one_off', dogCount: p.dogs.length, start, distanceMiles: p.place.distanceMiles, promotion, now, holidays }, cfg)
  if (!q.ok) return q
  const code = promo.ok ? (promo.data?.code ?? null) : null
  return ok({
    quote: q.data,
    lines: quoteLines(q.data, { promotionCode: code }),
    promotion: promo.ok && promo.data ? { id: promo.data.id, code: promo.data.code } : null,
    promotionError: promo.ok ? null : promo.message,
  })
}

/** Merge seam: takes one redemption under the cap. The lead repoints this to redeemPromotion(id). */
export async function takePromotion(c: Tx, id: string): Promise<boolean> {
  const took = await c.query(`update public.promotions set redeemed_count = redeemed_count + 1 where id = $1 and (max_redemptions is null or redeemed_count < max_redemptions)`, [id])
  return (took.rowCount ?? 0) > 0
}

/** Gives a redemption back when the card charge fails, so a failed booking does not use up a code. */
export async function releasePromotion(c: Tx, id: string) {
  await c.query(`update public.promotions set redeemed_count = greatest(0, redeemed_count - 1) where id = $1`, [id])
}

export async function quoteBooking(s: Session, raw: unknown, now = new Date()): Promise<Result<BookingQuote>> {
  const i = quoteInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'Choose a service, dogs and a time.')
  const cfg = await getConfig()
  const start = new Date(i.data.start)
  // Service role: promotions are admin-only rows; the household is still resolved from the session.
  return withService(async (c) => {
    const p = await prepare(c, s.userId, i.data.service, i.data.dogIds)
    if (!p.ok) return p
    const q = await priceOneOff(c, p.data, i.data.service, start, i.data.promotionCode, now, cfg)
    if (!q.ok) return q
    const bal = Number((await c.query(`select public.credit_balance($1) b`, [p.data.place.householdId])).rows[0].b)
    return ok({ ...q.data, creditBalanceCents: bal, dogs: p.data.dogs })
  })
}

// ---------- shifts ----------

export type NewShift = {
  householdId: string
  orderId: string
  planVisitId: string | null
  serviceId: string
  service: ServiceCode
  tier: 'one_off' | 'recurring'
  start: Date
  dogs: readonly { id: string; sizeClass: SizeClass | null }[]
  quote: Quote
  distanceMiles: number
  note: string | null
}

/** Inserts one open shift with its first posted pay (E3), so it shows on the board with a rate right away. */
export async function insertShift(c: Tx, a: NewShift, now: Date, cfg: Config): Promise<string> {
  const ids = a.dogs.map((d) => d.id)
  const stars = (
    await c.query(
      `select dog_id, avg(stars)::float avg from (
         select dog_id, stars, row_number() over (partition by dog_id order by created_at desc) n from public.dog_ratings where dog_id = any($1)
       ) r where n <= 5 group by dog_id`,
      [ids],
    )
  ).rows
  const sizes = a.dogs.map((d) => d.sizeClass ?? 'giant')
  const maxSize = sizes.reduce<SizeClass>((m, x) => (sizeRank(x) > sizeRank(m) ? x : m), 'small')
  const durationMin = cfg.prices[a.service].minutes
  const pay = postedPay(
    {
      start: a.start,
      durationMin,
      customerPriceCents: a.quote.customerPriceCents,
      dogs: a.dogs.map((d, i) => ({ sizeClass: sizes[i]!, avgStars: stars.find((x) => x.dog_id === d.id)?.avg ?? null })),
      distanceMiles: a.distanceMiles,
    },
    now,
    cfg,
  )
  const r = await c.query(
    `insert into public.shifts (household_id, order_id, plan_visit_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count,
        max_size_class, customer_price_cents, posted_pay_cents, posted_rate_cents_per_hr, take_floor_applied, same_day, holiday, out_of_area, owner_note)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) returning id`,
    [
      a.householdId,
      a.orderId,
      a.planVisitId,
      a.serviceId,
      a.tier,
      a.start,
      durationMin,
      durationMin + cfg.pay.bufferMinutes,
      ids,
      ids.length,
      maxSize,
      a.quote.customerPriceCents,
      pay.payCents,
      pay.rateCentsPerHr,
      pay.takeFloorApplied,
      a.quote.sameDay,
      a.quote.holiday,
      a.quote.outOfArea,
      a.note,
    ],
  )
  return r.rows[0].id as string
}

export async function insertLines(c: Tx, orderId: string, lines: readonly QuoteLine[], shiftId: string | null, prefix = '') {
  for (const l of lines) {
    await c.query(`insert into public.order_lines (order_id, shift_id, description, amount_cents) values ($1, $2, $3, $4)`, [
      orderId,
      shiftId,
      `${prefix}${l.label}`,
      l.variant === 'discount' || l.variant === 'credit' ? -l.cents : l.cents,
    ])
  }
}

/** After a failed attempt: tell the owner and leave admin a task (notification map: payment failed). */
export async function notifyPaymentFailed(c: Tx, a: { ownerId: string; householdId: string; orderId: string; amountCents: number; message: string; attempt: number }) {
  await c.query(`select public.outbox($1, 'payment_failed', $2, now(), $3)`, [
    a.ownerId,
    { order_id: a.orderId, amount_cents: a.amountCents, message: a.message },
    `payment_failed:${a.orderId}:${a.attempt}`,
  ])
  await c.query(`select public.outbox(null, 'payment_failed_admin', $1, now(), $2, 'admins')`, [
    { order_id: a.orderId, household_id: a.householdId, amount_cents: a.amountCents },
    `payment_failed_admin:${a.orderId}:${a.attempt}`,
  ])
  await c.query(`insert into public.admin_tasks (kind, household_id, note) values ('payment_failed', $1, $2)`, [a.householdId, `Order ${a.orderId}: ${a.message}`])
}

export async function notifyReceipt(c: Tx, ownerId: string, orderId: string, amountCents: number) {
  await c.query(`select public.outbox($1, 'receipt', $2, now(), $3)`, [ownerId, { order_id: orderId, amount_cents: amountCents }, `receipt:${orderId}`])
}

// ---------- checkout (WP-2.7) ----------

export const bookInput = z.object({
  service: z.enum(['walk30', 'walk60', 'checkin15']),
  dogIds: z.array(z.string().uuid()).min(1).max(4),
  start: z.string().datetime(),
  promotionCode: z.string().trim().max(40).optional().transform((v) => v || undefined),
  note: z.string().trim().max(1000).optional().transform((v) => v || undefined),
  useCredit: z.boolean().default(true),
})

export type BookResult =
  | { ok: true; orderId: string; shiftId: string; chargedCents: number; creditCents: number }
  | { ok: false; code: string; message: string; nearby?: string[]; orderId?: string }

/** The booking lock: one checkout at a time runs the guard, so two owners cannot both take the last walker. */
export async function bookingLock(c: Tx) {
  await c.query(`select pg_advisory_xact_lock(hashtextextended('booking', 0))`)
}

export async function bookOneOff(s: Session, raw: unknown, now = new Date()): Promise<BookResult> {
  const i = bookInput.safeParse(raw)
  if (!i.success) return { ok: false, code: ErrorCode.INVALID_INPUT, message: 'Choose a service, dogs and a time.' }
  const cfg = await getConfig()
  const start = new Date(i.data.start)
  if (start.getTime() < earliestBookable(now).getTime()) {
    return { ok: false, code: ErrorCode.TOO_SOON, message: `Book at least ${BOOKING_LEAD_HOURS} hours ahead.` }
  }
  // Service role: checkout writes orders, shifts and ledger rows, which owners can only read. The household
  // comes from the session, and every check below runs before anything is charged.
  return withService(async (c): Promise<BookResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    const p = await prepare(c, s.userId, i.data.service, i.data.dogIds)
    if (!p.ok) return p
    const prep = p.data
    const visit = visitFor(prep.place, i.data.service, prep.dogs, start, cfg)
    if (!visit) return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'We are still confirming your address. Booking opens once it is checked.' }

    await bookingLock(c)
    const ctx = await loadGuardContext(c, start, start)
    if (ctx.blackoutDates?.has(localDate(start, cfg.timezone))) {
      const { start: _s, ...base } = visit
      return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'We are closed that day. Here are the nearest open times.', nearby: nearbyTimes(base, start, ctx, now, cfg) }
    }
    if (inHold(ctx, visit.householdId, start)) {
      const { start: _s, ...base } = visit
      return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'Walks are paused for the weather then. Here are the nearest open times.', nearby: nearbyTimes(base, start, ctx, now, cfg) }
    }
    if (!isBookable(visit, ctx.openShifts, ctx.walkers, now, cfg)) {
      const { start: _s, ...base } = visit
      return { ok: false, code: ErrorCode.NO_WALKER_AVAILABLE, message: 'That time was just taken. Here are the nearest open times.', nearby: nearbyTimes(base, start, ctx, now, cfg) }
    }
    const q = await priceOneOff(c, prep, i.data.service, start, i.data.promotionCode, now, cfg)
    if (!q.ok) return q
    if (q.data.promotionError) return { ok: false, code: ErrorCode.INVALID_INPUT, message: q.data.promotionError }
    const { quote, lines, promotion } = q.data
    const description = `${serviceName(i.data.service)}, ${formatShortDate(start, cfg.timezone)} at ${formatClock(start, cfg.timezone)}`

    const order = (
      await c.query(
        `insert into public.orders (household_id, kind, amount_cents, discount_cents, surcharge_cents, promotion_id, status, description)
         values ($1, 'one_off', $2, $3, $4, $5, 'pending', $6) returning id`,
        [prep.place.householdId, quote.customerPriceCents, quote.promotionCents, quote.surchargesCents, promotion?.id ?? null, description],
      )
    ).rows[0].id as string
    if (promotion && !(await takePromotion(c, promotion.id))) return { ok: false, code: ErrorCode.INVALID_INPUT, message: 'That code has been used up.' }

    const outcome: PayOutcome = await payOrder(c, {
      orderId: order,
      householdId: prep.place.householdId,
      amountCents: quote.customerPriceCents,
      useCredit: i.data.useCredit,
      customerId: prep.customerId,
      description,
      attempt: 1,
    })
    if (!outcome.ok) {
      // Nothing is booked: the order stays as a failed record, the credit is restored, and no shift exists.
      await insertLines(c, order, lines, null)
      await markFailed(c, order, outcome, now, null)
      if (promotion) await releasePromotion(c, promotion.id)
      await notifyPaymentFailed(c, { ownerId: s.userId, householdId: prep.place.householdId, orderId: order, amountCents: outcome.cardCents, message: outcome.message, attempt: 1 })
      return { ok: false, code: outcome.code === 'no_card' ? 'no_card' : ErrorCode.PAYMENT_FAILED, message: outcome.message, orderId: order }
    }
    const shiftId = await insertShift(
      c,
      { householdId: prep.place.householdId, orderId: order, planVisitId: null, serviceId: prep.serviceId, service: i.data.service, tier: 'one_off', start, dogs: prep.dogs, quote, distanceMiles: prep.place.distanceMiles, note: i.data.note ?? null },
      now,
      cfg,
    )
    await insertLines(c, order, lines, shiftId)
    await markPaid(c, order, outcome)
    await notifyReceipt(c, s.userId, order, quote.customerPriceCents)
    // A waitlist request this booking satisfies is done (server/waitlist.ts).
    await c.query(
      `update public.slot_waitlist set status = 'booked' where household_id = $1 and service = $2 and status in ('waiting', 'notified')
          and abs(extract(epoch from (coalesce(opened_start, starts_at) - $3::timestamptz))) <= greatest(flex_minutes, 0) * 60`,
      [prep.place.householdId, i.data.service, start],
    )
    return { ok: true, orderId: order, shiftId, chargedCents: outcome.cardCents, creditCents: outcome.appliedCents }
  })
}

// ---------- confirmation (O-03) ----------

export type Confirmation = {
  orderId: string
  shiftId: string | null
  start: string | null
  serviceName: string
  serviceCode: ServiceCode | null
  dogNames: string[]
  lines: { description: string; amountCents: number }[]
  amountCents: number
  creditCents: number
  cardCents: number
  hasHomeAccess: boolean
  receiptUrl: string | null
  /** Every visit on the order, in order: one for a walk, one per visit or night for a stay. */
  visits: { id: string; start: string }[]
}

export async function loadConfirmation(s: Session, orderId: string): Promise<Confirmation | null> {
  if (!z.string().uuid().safeParse(orderId).success) return null
  return withUser(s.userId, async (c) => {
    const o = (await c.query(`select * from public.orders where id = $1 and status = 'paid'`, [orderId])).rows[0]
    if (!o) return null
    const sh = (
      await c.query(
        `select s.id, s.scheduled_start, sv.name, sv.code, (select array_agg(d.name order by d.name) from public.dogs d where d.id = any(s.dog_ids)) dogs
           from public.shifts s join public.services sv on sv.id = s.service_id where s.order_id = $1 order by s.scheduled_start limit 1`,
        [orderId],
      )
    ).rows[0]
    const lines = (await c.query(`select description, amount_cents from public.order_lines where order_id = $1 order by created_at, id`, [orderId])).rows
    const access = (await c.query(`select 1 from public.home_access where household_id = $1 and access_set_at is not null`, [o.household_id])).rowCount
    const visits = (await c.query(`select id, scheduled_start from public.shifts where order_id = $1 order by scheduled_start`, [orderId])).rows
    return {
      orderId,
      shiftId: sh?.id ?? null,
      start: sh ? new Date(sh.scheduled_start).toISOString() : null,
      serviceName: sh?.name ?? o.description ?? 'Your visit',
      serviceCode: (sh?.code as ServiceCode | undefined) ?? null,
      dogNames: sh?.dogs ?? [],
      lines: lines.map((l) => ({ description: l.description, amountCents: l.amount_cents })),
      amountCents: o.amount_cents,
      creditCents: o.credit_applied_cents,
      cardCents: o.card_cents,
      hasHomeAccess: (access ?? 0) > 0,
      receiptUrl: o.receipt_url,
      visits: visits.map((v) => ({ id: v.id as string, start: new Date(v.scheduled_start).toISOString() })),
    }
  })
}
