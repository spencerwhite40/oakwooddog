import type { Config } from '@opc/config'

export type LatLng = { lat: number; lng: number }

const R_EARTH_M = 6_371_008.8
const toRad = (d: number) => (d * Math.PI) / 180
const toDeg = (r: number) => (r * 180) / Math.PI
export const METERS_PER_MILE = 1609.344

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R_EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function milesBetween(a: LatLng, b: LatLng): number {
  return haversineMeters(a, b) / METERS_PER_MILE
}

/** The point `meters` away from `from` along `bearingDeg` (0 = north). */
export function destination(from: LatLng, bearingDeg: number, meters: number): LatLng {
  const d = meters / R_EARTH_M
  const b = toRad(bearingDeg)
  const lat1 = toRad(from.lat)
  const lng1 = toRad(from.lng)
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b))
  const lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2))
  return { lat: toDeg(lat2), lng: ((toDeg(lng2) + 540) % 360) - 180 }
}

// ---------- Geofence (Geofence and tracking specification) ----------

export type Reading = LatLng & { accuracyM: number; at: Date }

export type GeoPhase = 'approaching' | 'arrived' | 'walking' | 'returned'

export type GeofenceState = {
  phase: GeoPhase
  /** consecutive good readings meeting the pending condition */
  streak: number
}

export type GeoEvent = 'arrived' | 'walk_started' | 'returned' | null

export const initialGeofence: GeofenceState = { phase: 'approaching', streak: 0 }

/**
 * Feed one reading into the geofence. Poor-accuracy readings never trigger an event and reset the streak.
 * Two consecutive good readings are needed for each transition. Leaving and returning is the same walk.
 */
export function stepGeofence(state: GeofenceState, home: LatLng, r: Reading, cfg: Config): { state: GeofenceState; event: GeoEvent } {
  const g = cfg.geo
  if (state.phase === 'returned') return { state, event: null }
  if (r.accuracyM > g.goodAccuracyM) return { state: { ...state, streak: 0 }, event: null }
  const dist = haversineMeters(home, r)

  const condition =
    state.phase === 'approaching'
      ? dist <= g.arrivalRadiusM
      : state.phase === 'arrived'
        ? dist > g.walkStartDistanceM
        : dist <= g.arrivalRadiusM // walking: back in the return zone

  if (!condition) return { state: { ...state, streak: 0 }, event: null }
  const streak = state.streak + 1
  if (streak < g.consecutiveGoodReadings) return { state: { ...state, streak }, event: null }

  if (state.phase === 'approaching') return { state: { phase: 'arrived', streak: 0 }, event: 'arrived' }
  if (state.phase === 'arrived') return { state: { phase: 'walking', streak: 0 }, event: 'walk_started' }
  return { state: { phase: 'returned', streak: 0 }, event: 'returned' }
}

/** Run a whole path through the geofence. Used by tests and the simulator. */
export function runGeofence(home: LatLng, readings: readonly Reading[], cfg: Config): { event: Exclude<GeoEvent, null>; at: Date }[] {
  let s = initialGeofence
  const events: { event: Exclude<GeoEvent, null>; at: Date }[] = []
  for (const r of readings) {
    const out = stepGeofence(s, home, r, cfg)
    s = out.state
    if (out.event) events.push({ event: out.event, at: r.at })
  }
  return events
}

/** Server check for mark_arrived: within serverArrivalToleranceM of home unless manual. */
export function serverArrivalOk(home: LatLng, device: LatLng, cfg: Config): boolean {
  return haversineMeters(home, device) <= cfg.geo.serverArrivalToleranceM
}

/** Whether the client should record a new sample: every sampleSeconds or sampleMeters moved. */
export function shouldSample(last: Reading | null, next: Reading, cfg: Config): boolean {
  if (!last) return true
  if (next.at.getTime() - last.at.getTime() >= cfg.geo.sampleSeconds * 1000) return true
  return haversineMeters(last, next) >= cfg.geo.sampleMeters
}

export function pathMeters(points: readonly LatLng[]): number {
  let m = 0
  for (let i = 1; i < points.length; i++) m += haversineMeters(points[i - 1]!, points[i]!)
  return m
}
