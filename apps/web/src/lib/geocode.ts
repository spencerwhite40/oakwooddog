import 'server-only'
import { milesBetween } from '@opc/core'
import type { Config } from '@opc/config'
import { env, has } from './env'
import { serviceCenter } from './config'
import { matchAddress } from './oakwoodAddresses'

export type GeoResult = { lat: number; lng: number; label: string } | null

/** Mapbox forward geocoding, biased to Oakwood, Ohio. Returns null without a token or on any failure. */
export async function geocode(address: string, cfg: Config, fetcher: typeof fetch = fetch): Promise<GeoResult> {
  if (!has.geocoding()) return null
  const c = serviceCenter(cfg)
  const url = new URL('https://api.mapbox.com/search/geocode/v6/forward')
  url.searchParams.set('q', address)
  url.searchParams.set('country', 'us')
  url.searchParams.set('limit', '1')
  url.searchParams.set('types', 'address')
  url.searchParams.set('proximity', `${c.lng},${c.lat}`)
  url.searchParams.set('access_token', env().MAPBOX_TOKEN!)
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    const body = (await res.json()) as { features?: { geometry: { coordinates: [number, number] }; properties?: { full_address?: string } }[] }
    const f = body.features?.[0]
    if (!f) return null
    return { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], label: f.properties?.full_address ?? address }
  } catch {
    return null
  }
}

export type AreaCheck = {
  located: boolean
  lat: number | null
  lng: number | null
  distanceMiles: number | null
  inServiceArea: boolean | null
  oakwoodResident: boolean | null
}

/** Distance from the service center decides the out-of-area fee (section C) and walker residency (WP-1.5). */
export function classify(geo: GeoResult, cfg: Config): AreaCheck {
  if (!geo) return { located: false, lat: null, lng: null, distanceMiles: null, inServiceArea: null, oakwoodResident: null }
  const d = milesBetween(serviceCenter(cfg), geo)
  return {
    located: true,
    lat: geo.lat,
    lng: geo.lng,
    distanceMiles: Math.round(d * 100) / 100,
    inServiceArea: d <= cfg.surcharges.serviceAreaMiles,
    oakwoodResident: d <= cfg.service.oakwoodRadiusMiles,
  }
}

export type Placed = AreaCheck & {
  /** On the City of Oakwood address list. */
  oakwood: boolean
  /** The list's own spelling of the address, when it matched. */
  label: string | null
  zip: string | null
}

/**
 * Where an address is. A City of Oakwood address comes straight from the official list, with its own map
 * point. Anything else is looked up with the geocoder, unless the business takes Oakwood homes only, in which
 * case it is simply not placed and `oakwood` is false.
 */
export async function placeAddress(address: string, cfg: Config, unit = ''): Promise<Placed> {
  const m = matchAddress(address, unit)
  if (m) {
    const d = milesBetween(serviceCenter(cfg), m)
    return {
      located: true,
      lat: m.lat,
      lng: m.lng,
      distanceMiles: Math.round(d * 100) / 100,
      inServiceArea: true,
      oakwoodResident: true,
      oakwood: true,
      label: m.label,
      zip: m.zip,
    }
  }
  if (cfg.service.oakwoodOnly) return { ...classify(null, cfg), oakwood: false, label: null, zip: null }
  return { ...classify(await geocode(address, cfg), cfg), oakwood: false, label: null, zip: null }
}
