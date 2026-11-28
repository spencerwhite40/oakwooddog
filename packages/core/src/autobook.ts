/**
 * E5 auto-book, ranked. `pickAutoBookWalker` in eligibility.ts returns the winner; the job needs the whole
 * ordered list so it can fall back to the next walker when the first claim is refused (for example a
 * walker claimed an overlapping walk by hand since the candidates were loaded).
 */
import type { Config } from '@opc/config'
import { autoBookIneligibility, type AutoBookContext, type Interval, type Visit, type WalkerCandidate } from './eligibility'
import { addDays, localDate } from './time'

/** Eligible walkers for one open shift, best first: fewest claimed shifts in the next 7 days, then lowest id. */
export function rankAutoBookWalkers(
  visit: Visit,
  walkers: readonly WalkerCandidate[],
  now: Date,
  cfg: Config,
  ctx: AutoBookContext,
): WalkerCandidate[] {
  return walkers
    .filter((w) => autoBookIneligibility(visit, w, now, cfg, ctx) == null)
    .sort(
      (a, b) =>
        (ctx.claimedNext7Days[a.id] ?? 0) - (ctx.claimedNext7Days[b.id] ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
}

/** Shifts that start inside [now, now + 7 days). */
export function countNext7Days(shifts: readonly Interval[], now: Date): number {
  const end = addDays(now, 7).getTime()
  return shifts.filter((s) => s.start.getTime() >= now.getTime() && s.start.getTime() < end).length
}

/** Shifts that start on the same local calendar date as `day`. */
export function countOnLocalDay(shifts: readonly Interval[], day: Date, tz: string): number {
  const d = localDate(day, tz)
  return shifts.filter((s) => localDate(s.start, tz) === d).length
}

/** The context E5 needs for one visit, from each walker's shifts (claimed, active or done). */
export function autoBookContext(
  visit: Pick<Visit, 'start'>,
  postedRateCentsPerHr: number,
  shiftsByWalker: Record<string, readonly Interval[]>,
  now: Date,
  tz: string,
): AutoBookContext {
  const claimedNext7Days: Record<string, number> = {}
  const claimedOnDay: Record<string, number> = {}
  for (const [id, list] of Object.entries(shiftsByWalker)) {
    claimedNext7Days[id] = countNext7Days(list, now)
    claimedOnDay[id] = countOnLocalDay(list, visit.start, tz)
  }
  return { postedRateCentsPerHr, claimedNext7Days, claimedOnDay }
}
