import 'server-only'
import { googleMapsRouteUrl, planDay, travelLeg, zonedToUtc, type DayPlan, type LatLng, type LegTimes, type TravelLeg } from '@opc/core'
import { withService } from '@/lib/db'
import { env, has } from '@/lib/env'

/**
 * One walker's day on the road: their visits in time order, the drive into each, when to leave, how much
 * slack there is, and anything that cannot be reached on time. Road times come from the Mapbox Matrix API
 * when MAPBOX_TOKEN is set (cached), otherwise from the straight-line estimate the booking guard uses.
 */

export type RouteVisit = {
  id: string
  start: Date
  end: Date
  durationMin: number
  state: string
  serviceCode: string
  serviceName: string
  dogNames: string[]
  ownerName: string | null
  address: string | null
  home: LatLng | null
}

export type DayRoute = {
  date: string
  walkerId: string
  base: LatLng | null
  baseLabel: string | null
  visits: RouteVisit[]
  plan: DayPlan
  /** 'road' when every leg came from Mapbox, 'estimate' otherwise. */
  source: 'road' | 'estimate'
  mapsUrl: string | null
  /** Visits with no map location, so their drive could not be counted. */
  unlocated: number
}

const ROUTE_STATES = ['claimed', 'arrived', 'walking', 'dropping_off', 'complete']

export async function loadDayRoute(walkerId: string, date: string, tz = 'America/New_York'): Promise<DayRoute> {
  const from = zonedToUtc(date, '00:00', tz)
  const to = new Date(from.getTime() + 36 * 3_600_000) // covers DST days; filtered to the local date below
  const { base, baseLabel, rows } = await withService(async (c) => {
    const w = (await c.query(`select home_lat, home_lng, home_label from public.walker_profiles where user_id = $1`, [walkerId])).rows[0]
    const rows = (
      await c.query(
        `select s.id, s.scheduled_start, s.duration_min, s.state, sv.code, sv.name,
                h.lat, h.lng, concat_ws(', ', nullif(h.address1, ''), nullif(h.address2, ''), nullif(h.city, '')) as address,
                p.first_name,
                (select coalesce(array_agg(d.name order by d.name), '{}') from public.dogs d where d.id = any (s.dog_ids)) as dog_names
           from public.shifts s
           join public.services sv on sv.id = s.service_id
           join public.households h on h.id = s.household_id
           left join public.profiles p on p.id = h.owner_id
          where s.walker_id = $1 and s.state = any ($2::public.shift_state[])
            and s.scheduled_start >= $3 and s.scheduled_start < $4
          order by s.scheduled_start`,
        [walkerId, ROUTE_STATES, from, to],
      )
    ).rows
    return {
      base: w?.home_lat != null && w?.home_lng != null ? { lat: Number(w.home_lat), lng: Number(w.home_lng) } : null,
      baseLabel: (w?.home_label as string | null) ?? null,
      rows,
    }
  })
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
  const visits: RouteVisit[] = rows
    .map((r) => {
      const start = new Date(r.scheduled_start)
      return {
        id: r.id,
        start,
        end: new Date(start.getTime() + r.duration_min * 60_000),
        durationMin: r.duration_min,
        state: r.state,
        serviceCode: r.code,
        serviceName: r.name,
        dogNames: r.dog_names,
        ownerName: r.first_name,
        address: r.address || null,
        home: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
      }
    })
    .filter((v) => dayKey.format(v.start) === date)

  const points = [base, ...visits.map((v) => v.home)].filter((p): p is LatLng => p != null)
  const road = await roadTimes(points)
  const plan = planDay(
    base,
    visits.map((v) => ({ id: v.id, start: v.start, durationMin: v.durationMin, home: v.home, label: v.dogNames.join(', ') })),
    { legTimes: road.legTimes },
  )
  const stops = visits.map((v) => v.home).filter((p): p is LatLng => p != null)
  const mapsUrl = googleMapsRouteUrl(base ? [base, ...stops, base] : stops)
  return { date, walkerId, base, baseLabel, visits, plan, source: road.complete ? 'road' : 'estimate', mapsUrl, unlocated: visits.filter((v) => !v.home).length }
}

// ---------- road times ----------

const key = (p: LatLng) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`
/** Road times between homes barely change; keep them for a day per server process. */
const cache = new Map<string, { leg: TravelLeg; at: number }>()
const TTL_MS = 24 * 3_600_000

async function roadTimes(points: LatLng[]): Promise<{ legTimes: LegTimes; complete: boolean }> {
  const unique = [...new Map(points.map((p) => [key(p), p])).values()]
  let complete = has.geocoding() && unique.length >= 2
  const fresh = (a: LatLng, b: LatLng) => {
    const hit = cache.get(`${key(a)}>${key(b)}`)
    return hit && Date.now() - hit.at < TTL_MS ? hit.leg : null
  }
  const missing = unique.some((a) => unique.some((b) => a !== b && !fresh(a, b)))
  if (complete && missing) complete = await fetchMatrix(unique.slice(0, 25))
  return {
    legTimes: (a, b) => {
      const est = travelLeg(a, b)
      if (est.mode !== 'drive') return est // next door: walk over, whatever the road says
      return fresh(a, b) ?? est
    },
    complete,
  }
}

/** Mapbox Directions Matrix: every pair's driving time and distance in one request (up to 25 points). */
async function fetchMatrix(points: LatLng[], fetcher: typeof fetch = fetch): Promise<boolean> {
  const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';')
  const url = new URL(`https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coords}`)
  url.searchParams.set('annotations', 'duration,distance')
  url.searchParams.set('access_token', env().MAPBOX_TOKEN!)
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) return false
    const body = (await res.json()) as { code?: string; durations?: (number | null)[][]; distances?: (number | null)[][] }
    if (body.code !== 'Ok' || !body.durations || !body.distances) return false
    const now = Date.now()
    points.forEach((a, i) =>
      points.forEach((b, j) => {
        const sec = body.durations![i]?.[j]
        const m = body.distances![i]?.[j]
        if (i === j || sec == null || m == null) return
        // Matrix times are car door to car door; add the same park-and-walk-up allowance as the estimate.
        cache.set(`${key(a)}>${key(b)}`, { leg: { miles: Math.round((m / 1609.344) * 100) / 100, minutes: Math.ceil(sec / 60) + 3, mode: 'drive' }, at: now })
      }),
    )
    return true
  } catch {
    return false
  }
}

export const __test = { fetchMatrix, cache }
