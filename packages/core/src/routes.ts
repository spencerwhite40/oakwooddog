/** E8. Route suggestions. Geometry here; the Mapbox call is injected so this stays pure and testable. */
import type { Config } from '@opc/config'
import { destination, type LatLng } from './geo'

export type DirectionsResult = { distanceM: number; durationS: number; polyline: string }
export type Directions = (coords: LatLng[]) => Promise<DirectionsResult | null>

export type RouteOption = DirectionsResult & { optionIndex: number; bearing: number; waypoints: LatLng[] }

export const WAYPOINT_SPREAD_DEG = 35
export const INITIAL_RADIUS_M = 322 // about 0.2 miles
export const TARGET_M = 2000
export const MAX_RETRIES = 4

export function waypointsFor(home: LatLng, bearing: number, radiusM: number): [LatLng, LatLng] {
  return [destination(home, bearing - WAYPOINT_SPREAD_DEG, radiusM), destination(home, bearing + WAYPOINT_SPREAD_DEG, radiusM)]
}

async function routeForBearing(home: LatLng, bearing: number, cfg: Config, directions: Directions) {
  let radius = INITIAL_RADIUS_M
  let best: (DirectionsResult & { waypoints: LatLng[] }) | null = null
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const wps = waypointsFor(home, bearing, radius)
    const res = await directions([home, wps[0], wps[1], home])
    if (!res) break
    const candidate = { ...res, waypoints: wps }
    if (!best || Math.abs(res.distanceM - TARGET_M) < Math.abs(best.distanceM - TARGET_M)) best = candidate
    if (res.distanceM >= cfg.routes.minMeters && res.distanceM <= cfg.routes.maxMeters) return candidate
    radius = radius * (TARGET_M / Math.max(1, res.distanceM))
  }
  return best
}

function distinct(routes: RouteOption[], r: { polyline: string; distanceM: number }): boolean {
  return !routes.some((x) => x.polyline === r.polyline || Math.abs(x.distanceM - r.distanceM) < 1)
}

export async function buildRoutes(home: LatLng, cfg: Config, directions: Directions): Promise<RouteOption[]> {
  const out: RouteOption[] = []
  for (const offset of [0, 60]) {
    for (const b of [0, 120, 240]) {
      if (out.length >= cfg.routes.count) break
      const bearing = (b + offset) % 360
      const r = await routeForBearing(home, bearing, cfg, directions)
      if (r && distinct(out, r)) out.push({ ...r, bearing, optionIndex: out.length })
    }
    if (out.length >= cfg.routes.count) break
  }
  return out
}

/** A simple stand-in for Mapbox in local development: an out-and-back polygon scaled by road factor. */
export function fakeDirections(roadFactor = 1.3): Directions {
  return async (coords) => {
    let d = 0
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1]!
      const b = coords[i]!
      const dy = (b.lat - a.lat) * 111_320
      const dx = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180)
      d += Math.hypot(dx, dy)
    }
    const distanceM = Math.round(d * roadFactor)
    return { distanceM, durationS: Math.round(distanceM / 1.3), polyline: coords.map((c) => `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`).join(';') }
  }
}
