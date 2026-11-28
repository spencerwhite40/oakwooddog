/** WP-4.4 route picker helpers. Building the loops lives in routes.ts; this reads and describes them. */
import type { Config } from '@opc/config'
import { METERS_PER_MILE, type LatLng } from './geo'

/** Polylines are stored as "lat,lng;lat,lng" (the fake directions, Mapbox geometry and the walk summary). */
export function parsePolyline(s: string | null | undefined): LatLng[] {
  if (!s) return []
  const out: LatLng[] = []
  for (const pair of s.split(';')) {
    const [a, b] = pair.split(',')
    const lat = Number(a)
    const lng = Number(b)
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) out.push({ lat, lng })
  }
  return out
}

export function toPolyline(points: readonly LatLng[]): string {
  return points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';')
}

export function routeInRange(distanceM: number, cfg: Config): boolean {
  return distanceM >= cfg.routes.minMeters && distanceM <= cfg.routes.maxMeters
}

/** "1.2 mi, about 26 min" */
export function describeRoute(distanceM: number, durationS: number): string {
  const miles = Math.round((distanceM / METERS_PER_MILE) * 10) / 10
  return `${miles} mi, about ${Math.max(1, Math.round(durationS / 60))} min`
}

/** Loop 1, Loop 2, Loop 3 */
export const routeName = (optionIndex: number) => `Loop ${optionIndex + 1}`

/** A box around the points, for fitting a map. Null for no points. */
export function boundsOf(points: readonly LatLng[]): { center: LatLng; latDelta: number; lngDelta: number } | null {
  if (!points.length) return null
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  for (const p of points) {
    minLat = Math.min(minLat, p.lat)
    maxLat = Math.max(maxLat, p.lat)
    minLng = Math.min(minLng, p.lng)
    maxLng = Math.max(maxLng, p.lng)
  }
  const pad = 1.3
  return {
    center: { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 },
    latDelta: Math.max(0.004, (maxLat - minLat) * pad),
    lngDelta: Math.max(0.004, (maxLng - minLng) * pad),
  }
}
