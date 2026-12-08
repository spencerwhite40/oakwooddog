/**
 * G1 booking availability guard and E5 auto-book matching. One eligibility test shared by both.
 */
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import { sizeClasses } from '@opc/config'
import { milesBetween, type LatLng } from './geo'
import { travelConflict } from './travel'
import { addMinutes, hoursUntil, localDate, localParts, zonedToUtc, addLocalDays } from './time'

export type Interval = { start: Date; end: Date }

export type AvailabilityWindow = { weekday: number; start: string; end: string } // HH:MM local

export type AutoBookRule = {
  enabled: boolean
  serviceCodes: ServiceCode[]
  minRateCentsPerHr: number
  maxDistanceMiles: number
  maxDogs: number
  maxSizeClass: SizeClass
  onlyWithinAvailability: boolean
  earliestHoursAhead: number
  maxShiftsPerDay: number
}

export type WalkerCandidate = {
  id: string
  status: 'active' | 'pending' | 'deactivated'
  approved: boolean
  agreementCurrent: boolean
  trainingCurrent: boolean
  paused?: boolean
  home: LatLng | null
  maxDogs: number
  maxSizeClass: SizeClass
  availability: AvailabilityWindow[]
  blockedHouseholdIds: string[]
  /** Claimed (and active) shifts of this walker, with the home of each when known (for drive time). */
  claimed: (Interval & { home?: LatLng | null })[]
  rule: AutoBookRule | null
}

export type Visit = {
  id?: string
  householdId: string
  service: ServiceCode
  start: Date
  durationMin: number
  dogCount: number
  maxSizeClass: SizeClass
  home: LatLng
  inServiceArea: boolean
}

export type Ineligible =
  | 'inactive'
  | 'not_approved'
  | 'agreement'
  | 'training'
  | 'paused'
  | 'availability'
  | 'overlap'
  | 'out_of_area'
  | 'too_far'
  | 'dogs'
  | 'size'
  | 'blocked'
  | 'too_soon'

/** Default walker distance and notice when a walker has no auto-book rule. */
export const DEFAULT_MAX_DISTANCE_MILES = 3
export const DEFAULT_EARLIEST_HOURS_AHEAD = 2

export function sizeRank(s: SizeClass): number {
  return sizeClasses.indexOf(s)
}

/** Visits longer than this are overnight stays. */
export const OVERNIGHT_MIN = 240

export function visitInterval(v: Pick<Visit, 'start' | 'durationMin'>): Interval {
  return { start: v.start, end: addMinutes(v.start, v.durationMin) }
}

/** True when an availability window covers [start - buffer, end + buffer] on the visit's local date. */
export function availabilityCovers(windows: readonly AvailabilityWindow[], iv: Interval, bufferMin: number, tz: string): boolean {
  const from = addMinutes(iv.start, -bufferMin)
  const to = addMinutes(iv.end, bufferMin)
  const date = localDate(from, tz)
  const wd = localParts(from, tz).weekday
  return windows.some((w) => {
    if (w.weekday !== wd) return false
    const ws = zonedToUtc(date, w.start, tz)
    const we = w.end <= w.start ? zonedToUtc(addLocalDays(date, 1), w.end, tz) : zonedToUtc(date, w.end, tz)
    return ws.getTime() <= from.getTime() && to.getTime() <= we.getTime()
  })
}

export function walkerIneligibility(
  visit: Visit,
  w: WalkerCandidate,
  now: Date,
  cfg: Config,
  opts: { requireAvailability?: boolean } = {},
): Ineligible | null {
  const buffer = cfg.pay.conflictBufferMinutes
  if (w.status !== 'active') return 'inactive'
  if (!w.approved) return 'not_approved'
  if (!w.agreementCurrent) return 'agreement'
  if (!w.trainingCurrent) return 'training'
  if (w.paused) return 'paused'
  if (!visit.inServiceArea) return 'out_of_area'
  if (w.blockedHouseholdIds.includes(visit.householdId)) return 'blocked'
  const maxDogs = Math.min(w.maxDogs, w.rule?.maxDogs ?? w.maxDogs)
  if (visit.dogCount > maxDogs) return 'dogs'
  const maxSize = w.rule ? Math.min(sizeRank(w.maxSizeClass), sizeRank(w.rule.maxSizeClass)) : sizeRank(w.maxSizeClass)
  if (sizeRank(visit.maxSizeClass) > maxSize) return 'size'
  const maxMiles = w.rule?.maxDistanceMiles ?? DEFAULT_MAX_DISTANCE_MILES
  if (!w.home || milesBetween(w.home, visit.home) > maxMiles) return 'too_far'
  const earliest = w.rule?.earliestHoursAhead ?? DEFAULT_EARLIEST_HOURS_AHEAD
  if (hoursUntil(visit.start, now) < earliest) return 'too_soon'
  const iv = visitInterval(visit)
  // Back-to-back visits need the drive between the two homes, not only the flat buffer.
  if (w.claimed.some((c) => travelConflict(c, { ...iv, home: visit.home }, buffer))) return 'overlap'
  // An overnight stay runs past any day's window: the sitter only needs to be free to arrive.
  const needs = visit.durationMin > OVERNIGHT_MIN ? { start: iv.start, end: addMinutes(iv.start, 60) } : iv
  if ((opts.requireAvailability ?? true) && !availabilityCovers(w.availability, needs, buffer, cfg.timezone)) return 'availability'
  return null
}

/** Two intervals conflict when they overlap once `bufferMin` is added on both sides of `b`. */
export function intervalsConflict(a: Interval, b: Interval, bufferMin: number): boolean {
  const bs = b.start.getTime() - bufferMin * 60_000
  const be = b.end.getTime() + bufferMin * 60_000
  return a.start.getTime() < be && a.end.getTime() > bs
}

export function eligibleWalkers(visit: Visit, walkers: readonly WalkerCandidate[], now: Date, cfg: Config): WalkerCandidate[] {
  return walkers.filter((w) => walkerIneligibility(visit, w, now, cfg) == null)
}

// ---------- Bipartite matching (Kuhn's augmenting paths) ----------

/** Maximum matching size between shifts (left) and walkers (right). edges[i] = walker ids eligible for shift i. */
export function maxMatching(edges: readonly (readonly string[])[]): { size: number; assignment: (string | null)[] } {
  const owner = new Map<string, number>()
  const assignment: (string | null)[] = edges.map(() => null)
  const tryAssign = (i: number, seen: Set<string>): boolean => {
    for (const w of edges[i]!) {
      if (seen.has(w)) continue
      seen.add(w)
      const cur = owner.get(w)
      if (cur === undefined || tryAssign(cur, seen)) {
        owner.set(w, i)
        assignment[i] = w
        return true
      }
    }
    return false
  }
  let size = 0
  for (let i = 0; i < edges.length; i++) if (tryAssign(i, new Set())) size++
  return { size, assignment }
}

/**
 * G1. A visit is bookable when, after giving each overlapping open shift its own eligible walker,
 * one more eligible walker is still free for the new visit. Computed as a matching, not a head count.
 */
export function isBookable(
  visit: Visit,
  openShifts: readonly Visit[],
  walkers: readonly WalkerCandidate[],
  now: Date,
  cfg: Config,
): boolean {
  const buffer = cfg.pay.conflictBufferMinutes
  const iv = visitInterval(visit)
  const eligibleFor = (v: Visit) => eligibleWalkers(v, walkers, now, cfg).map((w) => w.id)
  const mine = eligibleFor(visit)
  if (mine.length === 0) return false
  const others = openShifts.filter((s) => s.id !== visit.id && intervalsConflict(visitInterval(s), iv, buffer)).map(eligibleFor)
  const before = maxMatching(others).size
  const after = maxMatching([...others, mine]).size
  return after === before + 1
}

/** G1 bookable_times: candidate starts (UTC) on a local date, every `stepMin`, filtered by the guard. */
export function bookableTimes(
  base: Omit<Visit, 'start'>,
  date: string,
  openShifts: readonly Visit[],
  walkers: readonly WalkerCandidate[],
  now: Date,
  cfg: Config,
  opts: { firstLocal?: string; lastLocal?: string; stepMin?: number } = {},
): Date[] {
  const first = zonedToUtc(date, opts.firstLocal ?? '07:00', cfg.timezone)
  const last = zonedToUtc(date, opts.lastLocal ?? '20:00', cfg.timezone)
  const step = opts.stepMin ?? 30
  const out: Date[] = []
  for (let t = first.getTime(); t <= last.getTime(); t += step * 60_000) {
    const start = new Date(t)
    if (start.getTime() <= now.getTime()) continue
    if (isBookable({ ...base, start }, openShifts, walkers, now, cfg)) out.push(start)
  }
  return out
}

// ---------- E5 auto-book ----------

export type AutoBookContext = {
  postedRateCentsPerHr: number
  /** claimed shifts per walker in the next 7 days */
  claimedNext7Days: Record<string, number>
  /** claimed shifts per walker on the visit's local date */
  claimedOnDay: Record<string, number>
}

export function autoBookIneligibility(visit: Visit, w: WalkerCandidate, now: Date, cfg: Config, ctx: AutoBookContext): string | null {
  const r = w.rule
  if (!r || !r.enabled) return 'no_rule'
  if (!r.serviceCodes.includes(visit.service)) return 'service'
  if (ctx.postedRateCentsPerHr < r.minRateCentsPerHr) return 'rate'
  if ((ctx.claimedOnDay[w.id] ?? 0) >= r.maxShiftsPerDay) return 'max_per_day'
  return walkerIneligibility(visit, w, now, cfg, { requireAvailability: r.onlyWithinAvailability })
}

/** E5. Fewest claimed shifts in the next 7 days, ties broken by lowest id. */
export function pickAutoBookWalker(
  visit: Visit,
  walkers: readonly WalkerCandidate[],
  now: Date,
  cfg: Config,
  ctx: AutoBookContext,
): WalkerCandidate | null {
  const candidates = walkers.filter((w) => autoBookIneligibility(visit, w, now, cfg, ctx) == null)
  candidates.sort((a, b) => (ctx.claimedNext7Days[a.id] ?? 0) - (ctx.claimedNext7Days[b.id] ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return candidates[0] ?? null
}
