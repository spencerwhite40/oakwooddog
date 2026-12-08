import 'server-only'
import { milesBetween, type LatLng } from '@opc/core'
import type { Config } from '@opc/config'
import { serviceCenter } from '@/lib/config'
import { withService } from '@/lib/db'
import { geocode } from '@/lib/geocode'
import { matchAddress } from '@/lib/oakwoodAddresses'

/** Farther than this from Oakwood is almost certainly a typo or a bad location fix. */
export const HOME_BASE_MAX_MILES = 40

export type HomeBase = { home: LatLng | null; label: string | null }

export async function loadHomeBase(walkerId: string): Promise<HomeBase> {
  return withService(async (c) => {
    const r = (await c.query(`select home_lat, home_lng, home_label from public.walker_profiles where user_id = $1`, [walkerId])).rows[0]
    return { home: r?.home_lat != null && r?.home_lng != null ? { lat: Number(r.home_lat), lng: Number(r.home_lng) } : null, label: r?.home_label ?? null }
  })
}

export type HomeBaseResult = { ok: true; label: string } | { ok: false; message: string }

/**
 * Set where a walker's day starts and ends, from an address (geocoded) or the phone's location. The
 * coordinates are server-set fields, so this writes as the service role after the caller checked the session.
 */
export async function setHomeBase(walkerId: string, input: { address: string } | { lat: number; lng: number }, cfg: Config, fetcher?: typeof fetch): Promise<HomeBaseResult> {
  let point: LatLng
  let label: string
  if ('address' in input) {
    // An Oakwood address comes straight from the city's list, no map service needed.
    const m = matchAddress(input.address)
    const g = m ? { lat: m.lat, lng: m.lng, label: `${m.label}, Oakwood` } : await geocode(input.address, cfg, fetcher)
    if (!g) return { ok: false, message: 'We could not find that address. Check the street and number, or use your current location.' }
    point = { lat: g.lat, lng: g.lng }
    label = g.label
  } else {
    point = { lat: input.lat, lng: input.lng }
    label = 'Set from my location'
  }
  if (milesBetween(point, serviceCenter(cfg)) > HOME_BASE_MAX_MILES) {
    return { ok: false, message: `That is more than ${HOME_BASE_MAX_MILES} miles from Oakwood. Check the address and try again.` }
  }
  const n = await withService(
    async (c) =>
      (await c.query(`update public.walker_profiles set home_lat = $2, home_lng = $3, home_label = $4 where user_id = $1`, [walkerId, point.lat, point.lng, label.slice(0, 200)])).rowCount,
  )
  if (!n) return { ok: false, message: 'We could not find your walker profile.' }
  return { ok: true, label }
}
