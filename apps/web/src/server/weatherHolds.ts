import 'server-only'
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import { addLocalDays, DAY_MS, isBookable, localDate, localTime, renderNotification, zonedToUtc } from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { rpc, withService, withUser, type Tx } from '@/lib/db'
import { payments } from '@/lib/stripe'
import { repriceShift } from '@/lib/walkerJobs'
import { bookingLock, earliestBookable, loadGuardContext, nearbyTimes, visitFor } from './booking'

/**
 * G3 weather holds (D-04) and the owner's choice (O-18, P-19). Declaring and lifting go through the SQL
 * functions in 0019 as the admin. A hold cancels every open or claimed walk that starts inside it (in the
 * whole area, or in the ZIP codes listed): no fee, no walker penalty or strike, the owner credited in full,
 * owner and walker notified. The owner then has 24 hours to turn the credit into a card refund or a new
 * time; without a choice the credit stays, which is the default.
 */

export const HOLD_CHOICE_HOURS = 24

/** Same words as public.ny_label in SQL: "Tue, Dec 2 at 7:00 AM". */
export function holdLabel(d: Date, tz = 'America/New_York'): string {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d)
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
  return `${day} at ${time}`
}

/** A datetime-local value ("2026-12-02T07:00") read as Oakwood time. */
export function localInputToUtc(v: string, tz: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(v.trim())
  return m ? zonedToUtc(m[1]!, m[2]!, tz) : null
}

export function parseZips(raw: string): { zips: string[] | null; bad: string[] } {
  const parts = raw.split(/[\s,]+/).map((z) => z.trim()).filter(Boolean)
  const bad = parts.filter((z) => !/^\d{5}$/.test(z))
  const zips = [...new Set(parts.filter((z) => /^\d{5}$/.test(z)))].sort()
  return { zips: zips.length ? zips : null, bad }
}

export type AffectedWalk = {
  shiftId: string
  start: string
  state: string
  service: string
  dogs: string
  owner: string | null
  zip: string | null
  walker: string | null
  priceCents: number
}

const AFFECTED_SELECT = `select s.id, s.scheduled_start, s.state::text, sv.name as service, public.shift_price_cents(s.id) as customer_price_cents, h.zip,
    coalesce((select string_agg(d.name, ', ' order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '') as dogs,
    nullif(trim(concat_ws(' ', o.first_name, o.last_name)), '') as owner, nullif(trim(concat_ws(' ', w.first_name, w.last_name)), '') as walker
  from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
  join public.profiles o on o.id = h.owner_id left join public.profiles w on w.id = s.walker_id`

const toWalk = (r: Record<string, any>): AffectedWalk => ({
  shiftId: r.id,
  start: new Date(r.scheduled_start).toISOString(),
  state: r.state,
  service: r.service,
  dogs: r.dogs,
  owner: r.owner,
  zip: r.zip,
  walker: r.walker,
  priceCents: r.customer_price_cents,
})

export type HoldPreview = { walks: AffectedWalk[]; creditCents: number; owners: number; walkers: number; ownerText: string; walkerText: string }

/** D-04 preview: the walks a hold would cancel now, and the notice each owner and walker would get. */
export async function previewHold(adminId: string, starts: Date, ends: Date, zips: string[] | null): Promise<HoldPreview> {
  const walks = await withUser(adminId, async (c) =>
    (
      await c.query(
        `${AFFECTED_SELECT} where s.state in ('open', 'claimed') and s.scheduled_start >= $1 and s.scheduled_start < $2
           and ($3::text[] is null or h.zip = any ($3::text[])) order by s.scheduled_start limit 500`,
        [starts, ends, zips],
      )
    ).rows.map(toWalk),
  )
  const text = renderNotification('weather_hold', { start: holdLabel(starts), end: holdLabel(ends) }).body
  return {
    walks,
    creditCents: walks.reduce((a, w) => a + w.priceCents, 0),
    owners: new Set(walks.map((w) => w.owner)).size,
    walkers: new Set(walks.filter((w) => w.walker).map((w) => w.walker)).size,
    ownerText: `${text} You can keep the credit, take a refund to your card, or pick a new time within ${HOLD_CHOICE_HOURS} hours.`,
    walkerText: text,
  }
}

export type HoldRow = {
  id: string
  startsAt: string
  endsAt: string
  reason: string
  zips: string[] | null
  createdAt: string
  createdBy: string | null
  liftedAt: string | null
  liftReason: string | null
  active: boolean
  cancelled: number
  creditedCents: number
  choices: { credit: number; refund: number; reschedule: number }
  walks: AffectedWalk[]
}

export async function loadHolds(adminId: string, now = new Date()): Promise<HoldRow[]> {
  return withUser(adminId, async (c) => {
    const holds = (
      await c.query(
        `select h.*, nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as by_name,
           (select count(*)::int from public.shifts s where s.weather_hold_id = h.id) as cancelled,
           (select coalesce(sum(s.cancel_credit_cents), 0)::int from public.shifts s where s.weather_hold_id = h.id) as credited,
           (select count(*)::int from public.weather_hold_choices x join public.shifts s on s.id = x.shift_id where s.weather_hold_id = h.id and x.choice = 'credit') as c_credit,
           (select count(*)::int from public.weather_hold_choices x join public.shifts s on s.id = x.shift_id where s.weather_hold_id = h.id and x.choice = 'refund') as c_refund,
           (select count(*)::int from public.weather_hold_choices x join public.shifts s on s.id = x.shift_id where s.weather_hold_id = h.id and x.choice = 'reschedule') as c_resched
         from public.weather_holds h left join public.profiles p on p.id = h.created_by
         where h.ends_at > $1::timestamptz - interval '30 days' order by h.starts_at desc limit 50`,
        [now],
      )
    ).rows
    const out: HoldRow[] = []
    for (const h of holds) {
      const walks = (await c.query(`${AFFECTED_SELECT} where s.weather_hold_id = $1 order by s.scheduled_start limit 200`, [h.id])).rows.map(toWalk)
      out.push({
        id: h.id,
        startsAt: new Date(h.starts_at).toISOString(),
        endsAt: new Date(h.ends_at).toISOString(),
        reason: h.reason,
        zips: h.zips,
        createdAt: new Date(h.created_at).toISOString(),
        createdBy: h.by_name,
        liftedAt: h.lifted_at ? new Date(h.lifted_at).toISOString() : null,
        liftReason: h.lift_reason,
        active: !h.lifted_at && new Date(h.ends_at).getTime() > now.getTime(),
        cancelled: h.cancelled,
        creditedCents: h.credited,
        choices: { credit: h.c_credit, refund: h.c_refund, reschedule: h.c_resched },
        walks,
      })
    }
    return out
  })
}

/** Cron sweep. Service role: a system step with no signed-in user. */
export async function runWeatherSweep(): Promise<{ cancelled: number; credited_cents: number } | { skipped: true }> {
  return withService(async (c) => {
    if (!(await c.query(`select pg_try_advisory_xact_lock(hashtextextended('job:weather', 0)) as ok`)).rows[0].ok) return { skipped: true as const }
    return (await c.query(`select public.apply_weather_holds() as r`)).rows[0].r
  })
}

export const declareHold = (adminId: string, starts: Date, ends: Date, reason: string, zips: string[] | null) =>
  withUser(adminId, (c) => rpc<{ hold_id: string; cancelled: number; credited_cents: number }>(c, 'declare_weather_hold', [starts, ends, reason, zips]))

export const liftHold = (adminId: string, holdId: string, reason: string) => withUser(adminId, (c) => rpc(c, 'lift_weather_hold', [holdId, reason]))

// ---------- O-18 / P-19: the owner's choice ----------

export type HoldChoiceKind = 'credit' | 'refund' | 'reschedule'

export type HoldChoiceView = {
  shiftId: string
  start: string
  service: string
  dogs: string
  priceCents: number
  hold: { reason: string; startsAt: string; endsAt: string }
  choice: { kind: HoldChoiceKind; refundCents: number; newShiftId: string | null; newStart: string | null; at: string } | null
  deadline: string
  canChoose: boolean
  refundableCents: number
  creditBalanceCents: number
  times: { start: string; label: string }[]
}

type OwnShift = {
  id: string
  household_id: string
  order_id: string | null
  service_id: string
  service_code: ServiceCode
  service_name: string
  scheduled_start: Date
  cancelled_at: Date
  customer_price_cents: number
  dog_ids: string[]
  dogs: string
  weather_hold_id: string
  reason: string
  starts_at: Date
  ends_at: Date
}

/** The owner's own weather-cancelled walk, read under their session (row-level security). */
async function ownHoldShift(c: Tx, shiftId: string): Promise<OwnShift | null> {
  if (!z.string().uuid().safeParse(shiftId).success) return null
  return (
    (
      await c.query(
        `select s.id, s.household_id, s.order_id, s.service_id, sv.code as service_code, sv.name as service_name, s.scheduled_start, s.cancelled_at,
           public.shift_price_cents(s.id) as customer_price_cents, s.dog_ids, s.weather_hold_id, w.reason, w.starts_at, w.ends_at,
           coalesce((select string_agg(d.name, ', ' order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '') as dogs
         from public.shifts s join public.services sv on sv.id = s.service_id join public.weather_holds w on w.id = s.weather_hold_id
         where s.id = $1 and s.household_id = public.my_household_id() and s.state = 'cancelled' and s.cancel_reason = 'weather_hold'`,
        [shiftId],
      )
    ).rows[0] ?? null
  )
}

/** Card money on the walk's order that can still go back: what the card paid, less refunds, capped at the price. */
async function refundable(c: Tx, sh: OwnShift): Promise<number> {
  if (!sh.order_id) return 0
  const o = (
    await c.query(
      `select o.card_cents, o.stripe_payment_intent_id, coalesce((select sum(r.amount_cents) from public.refunds r where r.order_id = o.id), 0)::int as refunded
       from public.orders o where o.id = $1`,
      [sh.order_id],
    )
  ).rows[0]
  if (!o || !o.stripe_payment_intent_id) return 0
  return Math.max(0, Math.min(sh.customer_price_cents, o.card_cents - o.refunded))
}

async function proposedTimes(sh: OwnShift, cfg: Config, now: Date): Promise<{ start: string; label: string }[]> {
  return withService(async (c) => {
    const base = await rescheduleBase(c, sh, cfg)
    if (!base) return []
    // Start looking on the day after the hold ends, at the walk's usual time.
    const day = addLocalDays(localDate(new Date(sh.ends_at), cfg.timezone), 1)
    const around = zonedToUtc(day, localTime(new Date(sh.scheduled_start), cfg.timezone), cfg.timezone)
    const ctx = await loadGuardContext(c, around, new Date(around.getTime() + 2 * DAY_MS))
    const starts = nearbyTimes(base, around, ctx, now, cfg, 6)
    const free: string[] = []
    for (const s of starts) if (!(await inActiveHold(c, new Date(s), sh.household_id))) free.push(s)
    return free.slice(0, 3).map((s) => ({ start: s, label: holdLabel(new Date(s), cfg.timezone) }))
  })
}

async function inActiveHold(c: Tx, start: Date, householdId: string): Promise<boolean> {
  return (await c.query(`select public.in_weather_hold($1, (select zip from public.households where id = $2)) as h`, [start, householdId])).rows[0].h
}

async function rescheduleBase(c: Tx, sh: OwnShift, cfg: Config) {
  const h = (await c.query(`select id, lat, lng, in_service_area, distance_miles_from_oakwood from public.households where id = $1`, [sh.household_id])).rows[0]
  const dogs = (await c.query(`select id, size_class from public.dogs where id = any ($1::uuid[])`, [sh.dog_ids])).rows as { id: string; size_class: SizeClass | null }[]
  const visit = visitFor(
    {
      householdId: h.id,
      home: h.lat == null || h.lng == null ? null : { lat: h.lat, lng: h.lng },
      inServiceArea: h.in_service_area,
      distanceMiles: Number(h.distance_miles_from_oakwood ?? 0),
    },
    sh.service_code,
    dogs.map((d) => ({ sizeClass: d.size_class })),
    new Date(sh.scheduled_start),
    cfg,
  )
  if (!visit) return null
  const { start: _s, ...base } = visit
  return base
}

export async function loadHoldChoice(s: Session, shiftId: string, cfg: Config, now = new Date()): Promise<HoldChoiceView | null> {
  const read = await withUser(s.userId, async (c) => {
    const sh = await ownHoldShift(c, shiftId)
    if (!sh) return null
    const ch = (
      await c.query(
        `select x.choice, x.refund_cents, x.new_shift_id, x.created_at, n.scheduled_start as new_start
         from public.weather_hold_choices x left join public.shifts n on n.id = x.new_shift_id where x.shift_id = $1`,
        [sh.id],
      )
    ).rows[0]
    const balance = (await c.query(`select public.credit_balance($1) as b`, [sh.household_id])).rows[0].b as number
    return { sh, ch, balance, refund: await refundable(c, sh) }
  })
  if (!read) return null
  const { sh, ch, balance, refund } = read
  const deadline = new Date(new Date(sh.cancelled_at).getTime() + HOLD_CHOICE_HOURS * 3_600_000)
  const canChoose = !ch && now.getTime() < deadline.getTime()
  return {
    shiftId: sh.id,
    start: new Date(sh.scheduled_start).toISOString(),
    service: sh.service_name,
    dogs: sh.dogs,
    priceCents: sh.customer_price_cents,
    hold: { reason: sh.reason, startsAt: new Date(sh.starts_at).toISOString(), endsAt: new Date(sh.ends_at).toISOString() },
    choice: ch
      ? {
          kind: ch.choice,
          refundCents: ch.refund_cents,
          newShiftId: ch.new_shift_id,
          newStart: ch.new_start ? new Date(ch.new_start).toISOString() : null,
          at: new Date(ch.created_at).toISOString(),
        }
      : null,
    deadline: deadline.toISOString(),
    canChoose,
    refundableCents: Math.min(refund, balance),
    creditBalanceCents: balance,
    times: canChoose ? await proposedTimes(sh, cfg, now) : [],
  }
}

export const choiceInput = z.discriminatedUnion('choice', [
  z.object({ shiftId: z.string().uuid(), choice: z.literal('credit') }),
  z.object({ shiftId: z.string().uuid(), choice: z.literal('refund') }),
  z.object({ shiftId: z.string().uuid(), choice: z.literal('reschedule'), start: z.string().datetime({ offset: true }) }),
])
export type ChoiceInput = z.input<typeof choiceInput>

export type ChoiceResult =
  | { ok: true; choice: HoldChoiceKind; refundCents: number; newShiftId: string | null }
  | { ok: false; code: string; message: string; times?: string[] }

/**
 * Record the owner's choice. The shift is first read under the owner's session, so only their own
 * weather-cancelled walk qualifies; the writes then run as the service role, because ledger rows, refunds,
 * orders and shifts are written only by trusted server steps (as at checkout). Every choice is final, and the
 * walk is never charged: a refund moves the credit back to the card, a new time is paid from that credit.
 */
export async function chooseHoldOption(s: Session, raw: unknown, cfg: Config, now = new Date()): Promise<ChoiceResult> {
  const p = choiceInput.safeParse(raw)
  if (!p.success) return { ok: false, code: 'INVALID_INPUT', message: 'Pick one of the options.' }
  const input = p.data
  const sh = await withUser(s.userId, (c) => ownHoldShift(c, input.shiftId))
  if (!sh) return { ok: false, code: 'NOT_FOUND', message: 'We could not find that walk.' }
  if (now.getTime() >= new Date(sh.cancelled_at).getTime() + HOLD_CHOICE_HOURS * 3_600_000) {
    return { ok: false, code: 'TOO_LATE', message: `The ${HOLD_CHOICE_HOURS} hours to choose have passed, so the credit stays on your account.` }
  }

  return withService(async (c): Promise<ChoiceResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    await c.query(`select pg_advisory_xact_lock(hashtextextended('credit:' || $1::text, 0))`, [sh.household_id])
    if ((await c.query(`select 1 from public.weather_hold_choices where shift_id = $1`, [sh.id])).rowCount) {
      return { ok: false, code: 'ALREADY_CHOSEN', message: 'You already chose what to do with this walk.' }
    }
    const balance = (await c.query(`select public.credit_balance($1) as b`, [sh.household_id])).rows[0].b as number

    if (input.choice === 'credit') {
      await c.query(`insert into public.weather_hold_choices (shift_id, household_id, choice, chosen_by) values ($1, $2, 'credit', $3)`, [sh.id, sh.household_id, s.userId])
      return { ok: true, choice: 'credit', refundCents: 0, newShiftId: null }
    }

    if (input.choice === 'refund') {
      const amount = Math.min(await refundable(c, sh), balance)
      if (amount <= 0) return { ok: false, code: 'NOTHING_TO_REFUND', message: 'This walk was paid with credit, so it stays as credit on your account.' }
      const pi = (await c.query(`select stripe_payment_intent_id from public.orders where id = $1 for update`, [sh.order_id])).rows[0].stripe_payment_intent_id as string
      await c.query(`insert into public.weather_hold_choices (shift_id, household_id, choice, refund_cents, chosen_by) values ($1, $2, 'refund', $3, $4)`, [
        sh.id,
        sh.household_id,
        amount,
        s.userId,
      ])
      await c.query(
        `insert into public.credit_ledger (household_id, delta_cents, reason, shift_id, order_id, note, created_by) values ($1, $2, 'refunded_to_card', $3, $4, 'Weather hold refund', $5)`,
        [sh.household_id, -amount, sh.id, sh.order_id, s.userId],
      )
      // Inside the transaction: if the refund fails nothing above is kept. The key makes a retry safe.
      const refund = await payments().refund({ paymentIntentId: pi, amountCents: amount, idempotencyKey: `weather-refund:${sh.id}` })
      await c.query(
        `insert into public.refunds (order_id, amount_cents, reason, issued_by, stripe_refund_id) values ($1, $2, 'Weather hold', $3, $4)
         on conflict (stripe_refund_id) where stripe_refund_id is not null do nothing`,
        [sh.order_id, amount, s.userId, refund.id],
      )
      await c.query(
        `update public.orders o set status = case when (select coalesce(sum(amount_cents), 0) from public.refunds where order_id = o.id) >= o.card_cents
           then 'refunded'::public.order_status else 'partially_refunded'::public.order_status end where o.id = $1`,
        [sh.order_id],
      )
      return { ok: true, choice: 'refund', refundCents: amount, newShiftId: null }
    }

    // Reschedule: a new walk at the same price, paid in full from the credit the hold gave.
    const start = new Date(input.start)
    if (start.getTime() < earliestBookable(now).getTime()) return { ok: false, code: 'TOO_SOON', message: 'Pick a later time.' }
    if (balance < sh.customer_price_cents) {
      return { ok: false, code: 'NO_CREDIT', message: 'The credit from this walk has been used, so we cannot move it. Book a new walk instead.' }
    }
    if (await inActiveHold(c, start, sh.household_id)) return { ok: false, code: 'IN_HOLD', message: 'That time is inside a weather hold. Pick another time.' }
    const base = await rescheduleBase(c, sh, cfg)
    if (!base) return { ok: false, code: 'NO_WALKER_AVAILABLE', message: 'We are confirming your address, so we cannot move this walk yet.' }
    await bookingLock(c)
    const ctx = await loadGuardContext(c, start, start)
    if (!isBookable({ ...base, start }, ctx.openShifts, ctx.walkers, now, cfg)) {
      return { ok: false, code: 'NO_WALKER_AVAILABLE', message: 'That time was just taken. Here are the nearest open times.', times: nearbyTimes(base, start, ctx, now, cfg) }
    }
    const description = `${sh.service_name}, ${holdLabel(start, cfg.timezone)} (moved after a weather hold)`
    const order = (
      await c.query(`insert into public.orders (household_id, kind, amount_cents, status, description) values ($1, 'one_off', $2, 'pending', $3) returning id`, [
        sh.household_id,
        sh.customer_price_cents,
        description,
      ])
    ).rows[0].id as string
    const applied = (await c.query(`select public.apply_credits($1, $2, $3) as a`, [sh.household_id, sh.customer_price_cents, order])).rows[0].a as number
    if (applied !== sh.customer_price_cents) throw new Error('credit did not cover the moved walk')
    await c.query(`update public.orders set status = 'paid', card_cents = 0 where id = $1`, [order])
    const old = (await c.query(`select * from public.shifts where id = $1`, [sh.id])).rows[0]
    const newShift = (
      await c.query(
        `insert into public.shifts (household_id, order_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class,
            customer_price_cents, posted_pay_cents, posted_rate_cents_per_hr, take_floor_applied, owner_note, rescheduled_from)
         values ($1, $2, $3, 'one_off', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
        [
          old.household_id,
          order,
          old.service_id,
          start,
          old.duration_min,
          old.walker_minutes,
          old.dog_ids,
          old.dog_count,
          old.max_size_class,
          old.customer_price_cents,
          old.posted_pay_cents,
          old.posted_rate_cents_per_hr,
          old.take_floor_applied,
          old.owner_note,
          old.id,
        ],
      )
    ).rows[0].id as string
    await c.query(`insert into public.order_lines (order_id, shift_id, description, amount_cents) values ($1, $2, $3, $4)`, [order, newShift, description, sh.customer_price_cents])
    await repriceShift(c, newShift, now, cfg)
    await c.query(
      `insert into public.weather_hold_choices (shift_id, household_id, choice, new_shift_id, chosen_by) values ($1, $2, 'reschedule', $3, $4)`,
      [sh.id, sh.household_id, newShift, s.userId],
    )
    await c.query(`select public.outbox($1, 'receipt', $2, now(), $3)`, [s.userId, { order_id: order, amount_cents: sh.customer_price_cents }, `receipt:${order}`])
    return { ok: true, choice: 'reschedule', refundCents: 0, newShiftId: newShift }
  })
}
