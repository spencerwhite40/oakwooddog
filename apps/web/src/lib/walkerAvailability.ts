import 'server-only'
import { z } from 'zod'
import { serviceCodes, sizeClasses, type Config, type ServiceCode, type SizeClass } from '@opc/config'
import { DEFAULT_EARLIEST_HOURS_AHEAD, DEFAULT_MAX_DISTANCE_MILES, eligibleWalkers, availabilityCovers, visitInterval } from '@opc/core'
import { availabilityWindow, autoBookRule } from '@opc/core/schemas'
import { withService, withUser } from './db'
import { loadCandidates, loadOpenVisits } from './walkerJobs'

/**
 * W-08 availability, limits and auto-book. Saved under the walker's own session (RLS: availability and
 * auto_book_rules are theirs alone). Before a change that narrows what they can take, G1 checks the booked
 * walks that still need a walker: any that would be left with nobody able to take them are listed for the
 * walker to confirm, and an admin task is opened for each once they save.
 */

export const MAX_WINDOWS_PER_DAY = 2
/** How far ahead G1 looks for walks a change would leave without a walker. */
export const STRANDED_LOOKAHEAD_DAYS = 14

export const availabilityForm = z
  .object({
    windows: z.array(availabilityWindow).max(7 * MAX_WINDOWS_PER_DAY),
    maxDogs: z.number().int().min(1).max(2),
    maxSizeClass: z.enum(sizeClasses),
    paused: z.boolean(),
    autoBook: autoBookRule,
  })
  .superRefine((v, ctx) => {
    for (const p of windowProblems(v.windows)) ctx.addIssue({ code: 'custom', path: ['windows', p.index, 'start'], message: p.message })
  })
export type AvailabilityInput = z.infer<typeof availabilityForm>

/**
 * Too many blocks on a day, or blocks that overlap. Checked on its own as well as in the schema, because
 * zod skips object refinements once another field fails, and the walker should see every problem at once.
 */
export function windowProblems(windows: { weekday: number; start: string; end: string }[]): { index: number; message: string }[] {
  const out: { index: number; message: string }[] = []
  const hhmm = /^\d{2}:\d{2}$/
  for (let d = 0; d < 7; d++) {
    const day = windows.map((w, i) => ({ ...w, i })).filter((w) => w.weekday === d && hhmm.test(w.start) && hhmm.test(w.end))
    if (day.length > MAX_WINDOWS_PER_DAY) out.push({ index: day[0]!.i, message: 'Two time blocks a day at most' })
    day.sort((a, b) => a.start.localeCompare(b.start))
    for (let k = 1; k < day.length; k++) if (day[k]!.start < day[k - 1]!.end) out.push({ index: day[k]!.i, message: 'Time blocks on one day cannot overlap' })
  }
  return out
}

export type AvailabilitySettings = AvailabilityInput & { hasRule: boolean }

export function defaultAutoBook(cfg: Config) {
  return {
    enabled: false,
    serviceCodes: [...serviceCodes] as ServiceCode[],
    minRateCentsPerHr: cfg.pay.bandMinCentsPerHr,
    maxDistanceMiles: DEFAULT_MAX_DISTANCE_MILES,
    maxDogs: 2,
    maxSizeClass: 'giant' as SizeClass,
    onlyWithinAvailability: true,
    earliestHoursAhead: DEFAULT_EARLIEST_HOURS_AHEAD,
    maxShiftsPerDay: 4,
  }
}

export async function loadAvailability(uid: string, cfg: Config): Promise<AvailabilitySettings> {
  return withUser(uid, async (c) => {
    const windows = (
      await c.query(
        `select weekday, to_char(start_local_time, 'HH24:MI') as start, to_char(end_local_time, 'HH24:MI') as "end"
           from public.availability where walker_id = $1 order by weekday, start_local_time`,
        [uid],
      )
    ).rows
    const p = (await c.query(`select max_dogs, max_size_class, paused from public.walker_profiles where user_id = $1`, [uid])).rows[0]
    const r = (await c.query(`select * from public.auto_book_rules where walker_id = $1`, [uid])).rows[0]
    return {
      windows,
      maxDogs: p?.max_dogs ?? 2,
      maxSizeClass: (p?.max_size_class ?? 'giant') as SizeClass,
      paused: p?.paused ?? false,
      hasRule: !!r,
      autoBook: r
        ? {
            enabled: r.enabled,
            serviceCodes: r.service_codes,
            minRateCentsPerHr: r.min_rate_cents_per_hr,
            maxDistanceMiles: Number(r.max_distance_miles),
            maxDogs: r.max_dogs,
            maxSizeClass: r.max_size_class,
            onlyWithinAvailability: r.only_within_availability,
            earliestHoursAhead: Number(r.earliest_hours_ahead),
            maxShiftsPerDay: r.max_shifts_per_day,
          }
        : defaultAutoBook(cfg),
    }
  })
}

export type StrandedShift = { id: string; start: Date; service: ServiceCode }
export type UncoveredOwn = { id: string; start: Date }

/**
 * G1: open walks in the next two weeks that this walker could take now and that nobody could take after
 * the change. Also the walker's own claimed walks that fall outside the new hours (still theirs; shown so
 * they are not surprised).
 */
export async function strandedBy(uid: string, next: AvailabilityInput, cfg: Config, now = new Date()) {
  // Trusted read: G1 has to see every walker's eligibility to know whether anyone else could cover a walk.
  // Nothing here is returned but shift times and service codes, and it writes nothing.
  return withService(async (c) => {
    const to = new Date(now.getTime() + STRANDED_LOOKAHEAD_DAYS * 86_400_000)
    const visits = await loadOpenVisits(c, now, { to })
    const { walkers } = await loadCandidates(c, now, cfg)
    const me = walkers.find((w) => w.id === uid)
    const stranded: StrandedShift[] = []
    const uncovered: UncoveredOwn[] = []
    if (!me) return { stranded, uncovered }
    const after = { ...me, availability: next.windows, maxDogs: next.maxDogs, maxSizeClass: next.maxSizeClass, paused: next.paused }
    const others = walkers.filter((w) => w.id !== uid)
    for (const v of visits) {
      const before = eligibleWalkers(v, [me], now, cfg).length > 0
      if (!before) continue
      if (eligibleWalkers(v, [after, ...others], now, cfg).length === 0) stranded.push({ id: v.id, start: v.start, service: v.service })
    }
    const own = (
      await c.query(
        `select id, scheduled_start, duration_min from public.shifts
          where walker_id = $1 and state = 'claimed' and scheduled_start > $2 and scheduled_start < $3 order by scheduled_start`,
        [uid, now, to],
      )
    ).rows
    for (const s of own) {
      const iv = visitInterval({ start: new Date(s.scheduled_start), durationMin: s.duration_min })
      if (!availabilityCovers(next.windows, iv, 0, cfg.timezone)) uncovered.push({ id: s.id, start: iv.start })
    }
    return { stranded, uncovered }
  })
}

export async function saveAvailability(uid: string, input: AvailabilityInput, stranded: StrandedShift[]) {
  await withUser(uid, async (c) => {
    await c.query(`delete from public.availability where walker_id = $1`, [uid])
    for (const w of input.windows)
      await c.query(`insert into public.availability (walker_id, weekday, start_local_time, end_local_time) values ($1, $2, $3, $4)`, [
        uid,
        w.weekday,
        w.start,
        w.end,
      ])
    await c.query(`update public.walker_profiles set max_dogs = $2, max_size_class = $3, paused = $4 where user_id = $1`, [
      uid,
      input.maxDogs,
      input.maxSizeClass,
      input.paused,
    ])
    const a = input.autoBook
    await c.query(
      `insert into public.auto_book_rules (walker_id, enabled, service_codes, min_rate_cents_per_hr, max_distance_miles, max_dogs, max_size_class,
                                           only_within_availability, earliest_hours_ahead, max_shifts_per_day)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (walker_id) do update set enabled = excluded.enabled, service_codes = excluded.service_codes,
         min_rate_cents_per_hr = excluded.min_rate_cents_per_hr, max_distance_miles = excluded.max_distance_miles,
         max_dogs = excluded.max_dogs, max_size_class = excluded.max_size_class,
         only_within_availability = excluded.only_within_availability, earliest_hours_ahead = excluded.earliest_hours_ahead,
         max_shifts_per_day = excluded.max_shifts_per_day`,
      [uid, a.enabled, a.serviceCodes, a.minRateCentsPerHr, a.maxDistanceMiles, a.maxDogs, a.maxSizeClass, a.onlyWithinAvailability, a.earliestHoursAhead, a.maxShiftsPerDay],
    )
  })
  if (!stranded.length) return
  // Trusted write: walkers cannot write admin_tasks. One open task per stranded walk, so saving twice
  // does not pile them up.
  await withService(async (c) => {
    for (const s of stranded)
      await c.query(
        `insert into public.admin_tasks (kind, shift_id, household_id, note, created_by)
         select 'walker_change_stranded', s.id, s.household_id, 'A walker narrowed their hours or limits and nobody else can take this walk yet', $2
           from public.shifts s
          where s.id = $1 and not exists (select 1 from public.admin_tasks t where t.kind = 'walker_change_stranded' and t.shift_id = s.id and t.status = 'open')`,
        [s.id, uid],
      )
  })
}
