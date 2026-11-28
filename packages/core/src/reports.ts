/**
 * Phase 6 reports, pure: the walker scorecard flags (WP-6.5), the margin dashboard (WP-6.6), the payout
 * arithmetic (WP-6.2) and the alert threshold on average take (WP-6.7). The database supplies the rows;
 * every rule and sum is here so it is tested once.
 */
import type { Config } from '@opc/config'
import { addLocalDays, localDate, weekStartMonday, TZ } from './time'

// ---------- WP-6.5 scorecard flags ----------

export const SCORECARD_RULES = {
  /** Average owner rating under this, over the last 10 rated walks. */
  minAvgRating: 4.0,
  ratingWindow: 10,
  /** This many releases (walker cancellations) inside 14 days. */
  cancellationsIn14Days: 2,
  /** Manual arrivals over this share of the last 20 walks. */
  maxManualArrivalShare: 0.2,
  /** Any of the last 10 walks shorter than 80% of the scheduled time. */
  shortWalkWindow: 10,
  /** GPS complete on under this share of the last 20 walks. */
  minGpsCompleteShare: 0.9,
  recentWindow: 20,
} as const

export type ScorecardInputs = {
  /** Average stars of the last 10 rated walks, null when none are rated. */
  lastRatedAvg: number | null
  lastRatedCount: number
  cancellations14d: number
  /** Newest first, up to 20 completed walks. */
  recent: { manualArrival: boolean; short: boolean; gpsComplete: boolean }[]
}

export type FlagCode = 'low_rating' | 'cancellations' | 'manual_arrivals' | 'short_walks' | 'gps_gaps'
export type Flag = { code: FlagCode; label: string; detail: string }

const pct = (x: number) => `${Math.round(x * 100)}%`

/** Which flags a walker trips. Empty when there is not enough history for a rule. */
export function scorecardFlags(i: ScorecardInputs): Flag[] {
  const R = SCORECARD_RULES
  const out: Flag[] = []
  if (i.lastRatedAvg != null && i.lastRatedCount > 0 && i.lastRatedAvg < R.minAvgRating) {
    out.push({ code: 'low_rating', label: 'Low rating', detail: `Average ${i.lastRatedAvg.toFixed(2)} over the last ${i.lastRatedCount} rated walks` })
  }
  if (i.cancellations14d >= R.cancellationsIn14Days) {
    out.push({ code: 'cancellations', label: 'Repeated cancellations', detail: `${i.cancellations14d} released walks in 14 days` })
  }
  const recent = i.recent.slice(0, R.recentWindow)
  if (recent.length) {
    const manual = recent.filter((w) => w.manualArrival).length / recent.length
    if (manual > R.maxManualArrivalShare) {
      out.push({ code: 'manual_arrivals', label: 'Manual arrivals', detail: `${pct(manual)} of the last ${recent.length} walks` })
    }
    const short = recent.slice(0, R.shortWalkWindow).filter((w) => w.short).length
    if (short > 0) {
      out.push({ code: 'short_walks', label: 'Short walks', detail: `${short} of the last ${Math.min(recent.length, R.shortWalkWindow)} walks under 80% of the time` })
    }
    const gps = recent.filter((w) => w.gpsComplete).length / recent.length
    if (gps < R.minGpsCompleteShare) {
      out.push({ code: 'gps_gaps', label: 'GPS gaps', detail: `GPS complete on ${pct(gps)} of the last ${recent.length} walks` })
    }
  }
  return out
}

// ---------- WP-6.6 margin ----------

export type MarginShift = {
  id: string
  service: string
  start: Date
  claimedAt: Date | null
  priceCents: number
  payCents: number
  walkerMinutes: number
  lockedRateCentsPerHr: number | null
  takeFloorApplied: boolean
}

export type ShiftTake = MarginShift & {
  takeCents: number
  takePerHourCents: number
  hoursOut: number | null
  bucket: string
  belowTarget: boolean
  belowFloor: boolean
}

export type TakeGroup = { key: string; shifts: number; revenueCents: number; payCents: number; takeCents: number; hours: number; takePerHourCents: number | null }
export type BucketRow = TakeGroup & { share: number; avgLockedRateCentsPerHr: number | null }
export type WeekRow = { weekStart: string; shifts: number; revenueCents: number; payCents: number; takeCents: number }

export type MarginReport = {
  targetCentsPerHr: number
  floorCentsPerHr: number
  shifts: ShiftTake[]
  total: TakeGroup
  rolling7: TakeGroup
  rolling28: TakeGroup
  byService: TakeGroup[]
  byBucket: BucketRow[]
  byWeek: WeekRow[]
  belowTarget: number
  belowFloor: number
}

/** Hours-out buckets follow the pay ramp steps: 72+, 48 to 72, ..., under 2, plus "not claimed". */
export function hoursOutBuckets(cfg: Config): string[] {
  const steps = [...cfg.pay.ramp].map((r) => r.hoursOut).sort((a, b) => b - a)
  const out = [`${steps[0]}+`]
  for (let i = 1; i < steps.length; i++) out.push(`${steps[i]} to ${steps[i - 1]}`)
  out.push(`under ${steps[steps.length - 1]}`)
  return out
}

export function bucketFor(hoursOut: number | null, cfg: Config): string {
  if (hoursOut == null) return 'not claimed'
  const steps = [...cfg.pay.ramp].map((r) => r.hoursOut).sort((a, b) => b - a)
  if (hoursOut >= steps[0]!) return `${steps[0]}+`
  for (let i = 1; i < steps.length; i++) if (hoursOut >= steps[i]!) return `${steps[i]} to ${steps[i - 1]}`
  return `under ${steps[steps.length - 1]}`
}

/** Take per walker-hour, whole cents, rounded half up. Null with no hours. */
export function takePerHour(takeCents: number, minutes: number): number | null {
  if (minutes <= 0) return null
  return Math.round((takeCents * 60) / minutes)
}

function group(key: string, rows: readonly ShiftTake[]): TakeGroup {
  const revenueCents = rows.reduce((s, r) => s + r.priceCents, 0)
  const payCents = rows.reduce((s, r) => s + r.payCents, 0)
  const minutes = rows.reduce((s, r) => s + r.walkerMinutes, 0)
  return { key, shifts: rows.length, revenueCents, payCents, takeCents: revenueCents - payCents, hours: minutes / 60, takePerHourCents: takePerHour(revenueCents - payCents, minutes) }
}

/**
 * Take per walker-hour on each completed walk, and the averages the dashboard shows. Averages are weighted by
 * walker hours (total take over total hours), so a long walk counts for more than a check-in.
 * Rolling windows end at `asOf` (inclusive) and cover the 7 or 28 local days before it.
 */
export function marginReport(rows: readonly MarginShift[], asOf: Date, cfg: Config, tz: string = TZ): MarginReport {
  const target = cfg.pay.targetTakeCentsPerHr
  const floor = cfg.pay.hardTakeFloorCentsPerHr
  const shifts: ShiftTake[] = rows.map((r) => {
    const takeCents = r.priceCents - r.payCents
    const tph = takePerHour(takeCents, r.walkerMinutes) ?? 0
    const hoursOut = r.claimedAt ? (r.start.getTime() - r.claimedAt.getTime()) / 3_600_000 : null
    return { ...r, takeCents, takePerHourCents: tph, hoursOut, bucket: bucketFor(hoursOut, cfg), belowTarget: tph < target, belowFloor: tph < floor }
  })
  const end = localDate(asOf, tz)
  const within = (days: number) => {
    const from = addLocalDays(end, -(days - 1))
    return shifts.filter((s) => {
      const d = localDate(s.start, tz)
      return d >= from && d <= end
    })
  }
  const by = <K extends string>(keys: readonly K[], f: (s: ShiftTake) => K) => keys.map((k) => group(k, shifts.filter((s) => f(s) === k)))
  const services = [...new Set(shifts.map((s) => s.service))].sort()
  const buckets = [...hoursOutBuckets(cfg), 'not claimed']
  const byBucket: BucketRow[] = by(buckets, (s) => s.bucket)
    .filter((g) => g.shifts > 0 || g.key !== 'not claimed')
    .map((g) => {
      const inB = shifts.filter((s) => s.bucket === g.key && s.lockedRateCentsPerHr != null)
      return {
        ...g,
        share: shifts.length ? g.shifts / shifts.length : 0,
        avgLockedRateCentsPerHr: inB.length ? Math.round(inB.reduce((t, s) => t + (s.lockedRateCentsPerHr ?? 0), 0) / inB.length) : null,
      }
    })
  const weeks = [...new Set(shifts.map((s) => weekStartMonday(localDate(s.start, tz))))].sort()
  const byWeek: WeekRow[] = weeks.map((w) => {
    const g = group(w, shifts.filter((s) => weekStartMonday(localDate(s.start, tz)) === w))
    return { weekStart: w, shifts: g.shifts, revenueCents: g.revenueCents, payCents: g.payCents, takeCents: g.takeCents }
  })
  return {
    targetCentsPerHr: target,
    floorCentsPerHr: floor,
    shifts,
    total: group('all', shifts),
    rolling7: group('7 days', within(7)),
    rolling28: group('28 days', within(28)),
    byService: by(services, (s) => s.service),
    byBucket,
    byWeek,
    belowTarget: shifts.filter((s) => s.belowTarget).length,
    belowFloor: shifts.filter((s) => s.belowFloor).length,
  }
}

// ---------- WP-6.2 payouts ----------

/** The Monday to Sunday week before the one holding `now`, as local dates. */
export function previousPayPeriod(now: Date, tz: string = TZ): { start: string; end: string } {
  const thisMonday = weekStartMonday(localDate(now, tz))
  const start = addLocalDays(thisMonday, -7)
  return { start, end: addLocalDays(start, 6) }
}

/** Net after deductions and any carried shortfall; a negative result is carried, never sent. */
export function payoutNet(grossCents: number, deductionCents: number, carryInCents: number): { netCents: number; carryOutCents: number } {
  const total = grossCents - deductionCents + carryInCents
  return { netCents: Math.max(total, 0), carryOutCents: Math.min(total, 0) }
}

/** Alert rule (WP-6.7): average take per walker-hour over the last 7 days below this. */
export const LOW_TAKE_ALERT_CENTS_PER_HR = 1000
