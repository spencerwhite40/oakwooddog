import 'server-only'
import { ErrorCode, addLocalDays, err, formatClock, localDate, localTime, ok, zonedToUtc, type Result, type Visit } from '@opc/core'
import type { Config } from '@opc/config'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, withUser, type Tx } from '@/lib/db'
import { checkVisitDogs, loadReadiness } from '@/lib/readiness'
import { serviceName } from '@/components/booking/quoteLines'
import { BOOK_DAYS_AHEAD, earliestBookable, householdPlace, loadGuardContext, slotsFor, visitFor, type GuardContext, type Slot } from './booking'
import { ownerHousehold } from './payments'

/**
 * When the time an owner wants is taken: the nearest open times that day, the same time on the next days,
 * and a waitlist for the exact time. The waitlist is re-checked by the cron job with the same booking
 * guard; when the time opens, the owner gets a message with a link straight to it.
 */

const DAY_MS = 86_400_000
/** How far ahead to look for the same time on other days. */
export const LOOK_AHEAD_DAYS = 14

const walkService = z.enum(['walk30', 'walk60', 'checkin15'])
const altInput = z.object({
  service: walkService,
  dogIds: z.array(z.string().uuid()).min(1).max(4),
  start: z.string().datetime(),
})

export type Option = { date: string; start: string; label: string; dayLabel: string; bestFit?: boolean }
export type Alternatives = {
  /** Open times on the same day, nearest first in the order of the day. */
  sameDay: Option[]
  /** The same clock time on the next days it is open. */
  sameTime: Option[]
  /** If nothing is open that day: the first day that has times, and a few of them. */
  nextOpenDay: { date: string; dayLabel: string; options: Option[] } | null
  /** Already waiting for this time. */
  waiting: boolean
}

const dayLabel = (date: string, cfg: Config) =>
  new Intl.DateTimeFormat('en-US', { timeZone: cfg.timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(zonedToUtc(date, '12:00', cfg.timezone))
const toOption = (s: Slot, date: string, cfg: Config): Option => ({ date, start: s.start, label: s.label, dayLabel: dayLabel(date, cfg), bestFit: s.bestFit })

type Base = Omit<Visit, 'start'>

/** The visit shape for this household and dogs, for the guard. Null if the home is not on the map yet. */
async function visitBase(c: Tx, householdId: string, service: z.infer<typeof walkService>, dogIds: string[], cfg: Config): Promise<Result<Base | null>> {
  const r = await loadReadiness(c, householdId)
  if (!r) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
  const dogs = checkVisitDogs(r, dogIds)
  if (!dogs.ok) return dogs
  const place = await householdPlace(c, householdId)
  const probe = visitFor(place, service, dogs.data, new Date(), cfg)
  return ok(probe ? (({ start: _s, ...rest }) => rest)(probe) : null)
}

/** Pure: the suggestions from a guard context already loaded for the look-ahead window. */
export function suggest(base: Base | null, around: Date, ctx: GuardContext, now: Date, cfg: Config): Omit<Alternatives, 'waiting'> {
  const tz = cfg.timezone
  const day = localDate(around, tz)
  const clock = localTime(around, tz)
  const today = localDate(now, tz)
  const last = addLocalDays(today, BOOK_DAYS_AHEAD)
  const open = (date: string) => slotsFor(base, date, ctx, now, cfg).filter((s) => s.available)

  const todays = open(day)
  const sameDay = [...todays]
    .sort((a, b) => Math.abs(Date.parse(a.start) - around.getTime()) - Math.abs(Date.parse(b.start) - around.getTime()))
    .slice(0, 4)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((s) => toOption(s, day, cfg))

  const sameTime: Option[] = []
  let nextOpenDay: Alternatives['nextOpenDay'] = null
  for (let i = 1; i <= LOOK_AHEAD_DAYS && (sameTime.length < 3 || (!todays.length && !nextOpenDay)); i++) {
    const d = addLocalDays(day, i)
    if (d > last) break
    const slots = open(d)
    const match = slots.find((s) => s.value === clock)
    if (match && sameTime.length < 3) sameTime.push(toOption(match, d, cfg))
    if (!todays.length && !nextOpenDay && slots.length) {
      const near = [...slots].sort((a, b) => Math.abs(minutes(a.value) - minutes(clock)) - Math.abs(minutes(b.value) - minutes(clock))).slice(0, 4)
      nextOpenDay = { date: d, dayLabel: dayLabel(d, cfg), options: near.sort((a, b) => a.start.localeCompare(b.start)).map((s) => toOption(s, d, cfg)) }
    }
  }
  return { sameDay, sameTime, nextOpenDay }
}
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

export async function alternatives(s: Session, raw: unknown, now = new Date()): Promise<Result<Alternatives>> {
  const p = altInput.safeParse(raw)
  if (!p.success) return err(ErrorCode.INVALID_INPUT, 'Choose a time.')
  const cfg = await getConfig()
  const around = new Date(p.data.start)
  const mine = await withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return null
    return { hh: h.id, base: await visitBase(c, h.id, p.data.service, p.data.dogIds, cfg) }
  })
  if (!mine) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
  if (!mine.base.ok) return mine.base
  const dayStart = zonedToUtc(localDate(around, cfg.timezone), '00:00', cfg.timezone)
  const ctx = await withService((c) => loadGuardContext(c, dayStart, new Date(dayStart.getTime() + (LOOK_AHEAD_DAYS + 1) * DAY_MS)))
  const waiting = await withService(
    async (c) =>
      (await c.query(`select 1 from public.slot_waitlist where household_id = $1 and service = $2 and starts_at = $3 and status = 'waiting'`, [mine.hh, p.data.service, around])).rowCount! > 0,
  )
  return ok({ ...suggest(mine.base.data, around, ctx, now, cfg), waiting })
}

const joinInput = altInput.extend({ flexMinutes: z.union([z.literal(0), z.literal(30), z.literal(60), z.literal(120)]).default(0) })

export type WaitlistEntry = { id: string; service: string; serviceLabel: string; start: string; dayLabel: string; timeLabel: string; flexMinutes: number; status: 'waiting' | 'notified'; dogIds: string[] }

export async function joinWaitlist(s: Session, raw: unknown, now = new Date()): Promise<Result<{ id: string }>> {
  const p = joinInput.safeParse(raw)
  if (!p.success) return err(ErrorCode.INVALID_INPUT, 'Choose a time.')
  const start = new Date(p.data.start)
  if (start.getTime() < earliestBookable(now).getTime()) return err(ErrorCode.INVALID_INPUT, 'That time is too soon to wait for. Pick one of the open times instead.')
  const cfg = await getConfig()
  if (localDate(start, cfg.timezone) > addLocalDays(localDate(now, cfg.timezone), BOOK_DAYS_AHEAD)) return err(ErrorCode.INVALID_INPUT, `Pick a time in the next ${BOOK_DAYS_AHEAD} days.`)
  const hh = await withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return null
    const r = await loadReadiness(c, h.id)
    const dogs = r ? checkVisitDogs(r, p.data.dogIds) : null
    return dogs?.ok ? h.id : 'dogs'
  })
  if (!hh) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
  if (hh === 'dogs') return err(ErrorCode.INVALID_INPUT, 'Choose dogs that are ready to walk.')
  return withService(async (c) => {
    const live = (await c.query(`select count(*)::int n from public.slot_waitlist where household_id = $1 and status = 'waiting'`, [hh])).rows[0].n as number
    if (live >= 10) return err(ErrorCode.INVALID_INPUT, 'You are already waiting for 10 times. Remove one to add another.')
    const r = await c.query<{ id: string }>(
      `insert into public.slot_waitlist (household_id, owner_id, service, dog_ids, starts_at, flex_minutes) values ($1, $2, $3, $4, $5, $6)
       on conflict (household_id, service, starts_at) where status in ('waiting', 'notified')
       do update set flex_minutes = excluded.flex_minutes, dog_ids = excluded.dog_ids, status = 'waiting', notified_at = null
       returning id`,
      [hh, s.userId, p.data.service, p.data.dogIds, start, p.data.flexMinutes],
    )
    return ok({ id: r.rows[0]!.id })
  })
}

export async function myWaitlist(ownerId: string, now = new Date()): Promise<WaitlistEntry[]> {
  const cfg = await getConfig()
  const rows = await withUser(ownerId, (c) =>
    c.query(
      `select id, service, dog_ids, starts_at, flex_minutes, status from public.slot_waitlist
        where owner_id = $1 and status in ('waiting', 'notified') and starts_at > $2 order by starts_at`,
      [ownerId, now],
    ),
  )
  return rows.rows.map((r) => {
    const start = new Date(r.starts_at)
    return {
      id: r.id,
      service: r.service,
      serviceLabel: serviceName(r.service),
      start: start.toISOString(),
      dayLabel: dayLabel(localDate(start, cfg.timezone), cfg),
      timeLabel: formatClock(start, cfg.timezone),
      flexMinutes: r.flex_minutes,
      status: r.status,
      dogIds: r.dog_ids,
    }
  })
}

export async function leaveWaitlist(ownerId: string, id: string): Promise<boolean> {
  if (!z.string().uuid().safeParse(id).success) return false
  return withService(async (c) => (await c.query(`update public.slot_waitlist set status = 'cancelled' where id = $1 and owner_id = $2 and status in ('waiting', 'notified')`, [id, ownerId])).rowCount! > 0)
}

/** Demand the admin can see: every live request, soonest first. */
export async function waitlistDemand(now = new Date()) {
  const cfg = await getConfig()
  const rows = await withService((c) =>
    c.query(
      `select w.id, w.service, w.starts_at, w.flex_minutes, w.status, w.created_at, p.first_name, p.last_name, h.id as household_id
         from public.slot_waitlist w join public.profiles p on p.id = w.owner_id join public.households h on h.id = w.household_id
        where w.status in ('waiting', 'notified') and w.starts_at > $1 order by w.starts_at limit 200`,
      [now],
    ),
  )
  return rows.rows.map((r) => {
    const start = new Date(r.starts_at)
    return {
      id: r.id as string,
      householdId: r.household_id as string,
      owner: `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim() || 'Owner',
      service: serviceName(r.service),
      when: `${dayLabel(localDate(start, cfg.timezone), cfg)}, ${formatClock(start, cfg.timezone)}`,
      flexMinutes: r.flex_minutes as number,
      status: r.status as 'waiting' | 'notified',
    }
  })
}

/**
 * The cron step: expire requests that are too close to book, and tell owners whose time has opened.
 * A request is matched against its own time first, then the nearest time inside its flexibility.
 */
export async function checkWaitlist(now = new Date()): Promise<{ checked: number; notified: number; expired: number }> {
  const cfg = await getConfig()
  const minStart = earliestBookable(now)
  return withService(async (c) => {
    const expired = (await c.query(`update public.slot_waitlist set status = 'expired' where status in ('waiting', 'notified') and starts_at < $1`, [minStart])).rowCount ?? 0
    const rows = (await c.query(`select * from public.slot_waitlist where status = 'waiting' order by starts_at limit 500`)).rows
    if (!rows.length) return { checked: 0, notified: 0, expired }
    const from = new Date(Math.min(...rows.map((r) => new Date(r.starts_at).getTime())) - DAY_MS)
    const to = new Date(Math.max(...rows.map((r) => new Date(r.starts_at).getTime())) + DAY_MS)
    const ctx = await loadGuardContext(c, from, to)
    let notified = 0
    for (const r of rows) {
      const base = await visitBase(c, r.household_id, r.service, r.dog_ids, cfg)
      if (!base.ok || !base.data) continue
      const want = new Date(r.starts_at)
      const day = localDate(want, cfg.timezone)
      const open = slotsFor(base.data, day, ctx, now, cfg)
        .filter((s) => s.available && Math.abs(Date.parse(s.start) - want.getTime()) <= r.flex_minutes * 60_000)
        .sort((a, b) => Math.abs(Date.parse(a.start) - want.getTime()) - Math.abs(Date.parse(b.start) - want.getTime()))
      const hit = open[0]
      if (!hit) continue
      const at = new Date(hit.start)
      await c.query(`update public.slot_waitlist set status = 'notified', notified_at = $2, opened_start = $3 where id = $1`, [r.id, now, at])
      await c.query(`select public.outbox($1, 'waitlist_open', $2, now(), $3)`, [
        r.owner_id,
        {
          day: dayLabel(day, cfg),
          time: formatClock(at, cfg.timezone),
          service: serviceName(r.service).toLowerCase(),
          book_service: r.service,
          book_date: day,
          book_time: localTime(at, cfg.timezone),
          dog_ids: r.dog_ids,
          waitlist_id: r.id,
        },
        `waitlist_open:${r.id}:${at.toISOString()}`,
      ])
      notified++
    }
    return { checked: rows.length, notified, expired }
  })
}
