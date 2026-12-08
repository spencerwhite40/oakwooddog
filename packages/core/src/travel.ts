import { haversineMeters, METERS_PER_MILE, type LatLng } from './geo'

/**
 * Drive time between homes, and a day's route with it.
 *
 * Oakwood is about a square mile of grid streets, so a straight-line estimate is close: the road distance is
 * the straight line times a detour factor, driven at a neighborhood speed, plus a fixed allowance to park,
 * get out and reach the door. The route planner can swap in real road times (Mapbox Matrix) when it has
 * them; the booking guard uses this estimate so it stays fast and works offline.
 */
export const TRAVEL = {
  /** Road miles per straight-line mile on Oakwood's grid. */
  detour: 1.35,
  /** Average door-to-door driving speed in town, mph. */
  mph: 22,
  /** Park, get out, reach the door, and back in the car afterwards. */
  handoffMin: 3,
  /** Homes closer than this are the same stop: walk over, no drive. */
  sameStopMiles: 0.05,
  /** Walking pace between neighbors, mph. */
  walkMph: 3,
} as const

export type TravelLeg = { miles: number; minutes: number; mode: 'same' | 'walk' | 'drive' }

/** Estimated travel between two homes. Next-door homes are walked; everything else is driven. */
export function travelLeg(a: LatLng, b: LatLng): TravelLeg {
  const straight = haversineMeters(a, b) / METERS_PER_MILE
  const miles = Math.round(straight * TRAVEL.detour * 100) / 100
  if (straight < TRAVEL.sameStopMiles) return { miles, minutes: 0, mode: 'same' }
  const walkMin = (miles / TRAVEL.walkMph) * 60
  if (walkMin <= 4) return { miles, minutes: Math.ceil(walkMin), mode: 'walk' }
  return { miles, minutes: Math.ceil((miles / TRAVEL.mph) * 60 + TRAVEL.handoffMin), mode: 'drive' }
}

export function driveMinutes(a: LatLng, b: LatLng): number {
  return travelLeg(a, b).minutes
}

export type TimedStop = { start: Date; end: Date; home?: LatLng | null }

/**
 * Minutes needed between the end of `first` and the start of `second`: the travel time between the two
 * homes, never less than the flat buffer. Unknown homes fall back to the buffer.
 */
export function gapNeeded(first: TimedStop, second: TimedStop, bufferMin: number): number {
  if (!first.home || !second.home) return bufferMin
  return Math.max(bufferMin, driveMinutes(first.home, second.home))
}

/** Whether two visits by the same walker clash once travel between them is counted. */
export function travelConflict(a: TimedStop, b: TimedStop, bufferMin: number): boolean {
  const [first, second] = a.start.getTime() <= b.start.getTime() ? [a, b] : [b, a]
  if (first.end.getTime() > second.start.getTime()) return true
  return second.start.getTime() - first.end.getTime() < gapNeeded(first, second, bufferMin) * 60_000
}

// ---------- the day's route ----------

export type RouteStop = { id: string; start: Date; durationMin: number; home: LatLng | null; label: string }
export type PlannedLeg = {
  /** Stop this leg drives to. */
  toId: string
  from: 'home' | string
  miles: number
  minutes: number
  mode: TravelLeg['mode']
  /** When to leave the previous place to arrive `arriveEarlyMin` before the start. */
  leaveBy: Date
  /** Free minutes before having to leave (negative: running late). */
  slackMin: number
  late: boolean
}
export type DayPlan = {
  legs: PlannedLeg[]
  returnLeg: { miles: number; minutes: number } | null
  totalMiles: number
  totalDriveMin: number
  /** Visits that cannot be reached on time from the one before. */
  lateCount: number
  firstLeaveBy: Date | null
  /** Last visit ends, plus the drive home. */
  homeBy: Date | null
}

export type LegTimes = (a: LatLng, b: LatLng) => TravelLeg

/**
 * Plan a day of fixed-time visits in time order: the drive into each, when to leave, the slack, and any
 * visit that cannot be reached on time. `legTimes` can supply real road times; the estimate is the default.
 */
export function planDay(base: LatLng | null, stops: readonly RouteStop[], opts: { arriveEarlyMin?: number; legTimes?: LegTimes } = {}): DayPlan {
  const early = opts.arriveEarlyMin ?? 5
  const leg = opts.legTimes ?? travelLeg
  const ordered = [...stops].sort((a, b) => a.start.getTime() - b.start.getTime())
  const legs: PlannedLeg[] = []
  let at: LatLng | null = base
  let freeAt: Date | null = null
  let fromId: 'home' | string = 'home'
  for (const s of ordered) {
    const t = at && s.home ? leg(at, s.home) : { miles: 0, minutes: 0, mode: 'same' as const }
    const leaveBy = new Date(s.start.getTime() - (t.minutes + early) * 60_000)
    const slackMin = freeAt ? Math.floor((leaveBy.getTime() - freeAt.getTime()) / 60_000) : 0
    legs.push({ toId: s.id, from: fromId, miles: t.miles, minutes: t.minutes, mode: t.mode, leaveBy, slackMin, late: freeAt != null && slackMin + early < 0 })
    freeAt = new Date(s.start.getTime() + s.durationMin * 60_000)
    at = s.home ?? at
    fromId = s.id
  }
  const last = ordered.at(-1)
  const back = base && last?.home ? leg(last.home, base) : null
  const totalMiles = Math.round((legs.reduce((n, l) => n + l.miles, 0) + (back?.miles ?? 0)) * 10) / 10
  const totalDriveMin = legs.reduce((n, l) => n + l.minutes, 0) + (back?.minutes ?? 0)
  return {
    legs,
    returnLeg: back ? { miles: back.miles, minutes: back.minutes } : null,
    totalMiles,
    totalDriveMin,
    lateCount: legs.filter((l) => l.late).length,
    firstLeaveBy: legs[0]?.leaveBy ?? null,
    homeBy: freeAt ? new Date(freeAt.getTime() + (back?.minutes ?? 0) * 60_000) : null,
  }
}

/**
 * Extra travel minutes a new visit adds to a day, inserted where its start time puts it. Lower is a
 * better fit; the scheduler uses it to suggest times that keep visits close together.
 */
export function addedTravelMinutes(base: LatLng | null, day: readonly RouteStop[], visit: RouteStop): number {
  return planDay(base, [...day, visit]).totalDriveMin - planDay(base, day).totalDriveMin
}

/** A Google Maps driving link through the stops in order: opens in the Maps app on phones. */
export function googleMapsRouteUrl(points: readonly LatLng[]): string | null {
  if (points.length < 2) return null
  const fmt = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`
  const url = new URL('https://www.google.com/maps/dir/')
  url.searchParams.set('api', '1')
  url.searchParams.set('origin', fmt(points[0]!))
  url.searchParams.set('destination', fmt(points.at(-1)!))
  if (points.length > 2) url.searchParams.set('waypoints', points.slice(1, -1).slice(0, 9).map(fmt).join('|'))
  url.searchParams.set('travelmode', 'driving')
  return url.toString()
}
