import 'server-only'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import type { Config } from '@opc/config'
import { buildRoutes, fakeDirections, toPolyline, type Directions, type LatLng, type RouteOptionView } from '@opc/core'
import { decrypt, keyringFromEnv, type Keyring } from '@opc/core/crypto'
import { rpc, withService, withUser, type RpcResult } from './db'
import { env } from './env'
import { localUploadRoot, sniffType } from './storage'

/**
 * The walk's outside pieces, each an adapter with a local stand-in:
 * - walk photos (WP-4.7, WP-4.8): Supabase Storage bucket `walk-photos`, or files under .local-stack
 * - route loops (WP-4.4): Mapbox walking directions, or the geometric fake in packages/core
 * - home access (WP-4.3): decrypted here with ACCESS_KEY after reveal_access checks the window and logs it
 */

// ---------- walk photos ----------

export const WALK_PHOTOS_BUCKET = 'walk-photos'
export const MAX_WALK_PHOTO_BYTES = 8 * 1024 * 1024
const PHOTO_PATH = /^([0-9a-f-]{36})\/([0-9a-f]{32})\.(jpg|png)$/

export function walkPhotoPath(shiftId: string, name: string, ext: 'jpg' | 'png'): string {
  return `${shiftId}/${name}.${ext}`
}

function localPhotoFile(path: string): string {
  if (!PHOTO_PATH.test(path)) throw new Error('bad photo path')
  const root = join(localUploadRoot(), WALK_PHOTOS_BUCKET)
  const full = resolve(/*turbopackIgnore: true*/ root, path)
  if (!full.startsWith(root + sep)) throw new Error('bad photo path')
  return full
}

/** Save a walk photo. The same path twice (a retried upload) overwrites with the same bytes. */
export async function saveWalkPhoto(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const e = env()
  if (e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY) {
    const client = createClient(e.SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await client.storage.from(WALK_PHOTOS_BUCKET).upload(path, bytes, { contentType, upsert: true })
    if (error) throw new Error(`photo upload failed: ${error.message}`)
    return
  }
  if (e.APP_ENV === 'production') throw new Error('Walk photos need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in production')
  const f = localPhotoFile(path)
  await mkdir(dirname(f), { recursive: true })
  await writeFile(f, bytes)
}

export async function readLocalWalkPhoto(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(localPhotoFile(path)))
  } catch {
    return null
  }
}

export function photoType(bytes: Uint8Array): 'jpg' | 'png' | null {
  const t = sniffType(bytes.subarray(0, 16))
  return t === 'image/jpeg' ? 'jpg' : t === 'image/png' ? 'png' : null
}

// ---------- route loops ----------

/** Mapbox walking directions for a loop through the waypoints, or null on any failure. */
export function mapboxDirections(token: string, profile: string, fetcher: typeof fetch = fetch): Directions {
  return async (coords) => {
    const path = coords.map((c) => `${c.lng.toFixed(6)},${c.lat.toFixed(6)}`).join(';')
    const url = new URL(`https://api.mapbox.com/directions/v5/mapbox/${profile}/${path}`)
    url.searchParams.set('geometries', 'geojson')
    url.searchParams.set('overview', 'full')
    url.searchParams.set('access_token', token)
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(6000) })
      if (!res.ok) return null
      const body = (await res.json()) as { routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[] }
      const r = body.routes?.[0]
      if (!r) return null
      return {
        distanceM: Math.round(r.distance),
        durationS: Math.round(r.duration),
        polyline: toPolyline(r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }))),
      }
    } catch {
      return null
    }
  }
}

export function defaultDirections(cfg: Config): Directions {
  const token = env().MAPBOX_TOKEN
  return token ? mapboxDirections(token, cfg.routes.profile) : fakeDirections()
}

type RouteRow = { id: string; option_index: number; distance_m: number; duration_s: number; polyline: string }
const routeView = (r: RouteRow): RouteOptionView => ({ id: r.id, optionIndex: r.option_index, distanceM: r.distance_m, durationS: r.duration_s, polyline: r.polyline })

/**
 * The household's three loops for this walk (E8). Cached per household: the first walker to open the
 * picker builds them, everyone after reads the cache. Only the walker of the shift can ask.
 */
export async function routesForShift(uid: string, shiftId: string, cfg: Config, directions: Directions = defaultDirections(cfg)): Promise<RpcResult<{ routes: RouteOptionView[]; cached: boolean }>> {
  const d = await withUser(uid, (c) => rpc<{ shift: { household_id: string }; address: { lat: number | null; lng: number | null }; routes: RouteRow[] }>(c, 'walker_shift_detail', [shiftId]))
  if (!d.ok) return d
  if (d.data.routes.length) return { ok: true, data: { routes: d.data.routes.map(routeView), cached: true } }
  const { lat, lng } = d.data.address
  if (lat == null || lng == null) return { ok: true, data: { routes: [], cached: false } }
  const home: LatLng = { lat, lng }
  const built = await buildRoutes(home, cfg, directions)
  const hh = d.data.shift.household_id
  // route_options has no client write policy; the server writes geometry for the household of the walker's
  // own shift, read above under RLS.
  const rows = await withService(async (c) => {
    for (const o of built) {
      await c.query(
        `insert into public.route_options (household_id, option_index, polyline, distance_m, duration_s, waypoints)
         values ($1, $2, $3, $4, $5, $6) on conflict (household_id, option_index) do nothing`,
        [hh, o.optionIndex, o.polyline, o.distanceM, o.durationS, JSON.stringify(o.waypoints)],
      )
    }
    return (await c.query(`select id, option_index, distance_m, duration_s, polyline from public.route_options where household_id = $1 order by option_index`, [hh])).rows as RouteRow[]
  })
  return { ok: true, data: { routes: rows.map(routeView), cached: false } }
}

// ---------- home access ----------

function ring(): Keyring | null {
  try {
    return keyringFromEnv(process.env)
  } catch {
    return null
  }
}

/** Reveal the home access for a claimed walk. Values are never logged; the reveal row names the fields only. */
export async function revealAccessFor(uid: string, shiftId: string, ip: string | null): Promise<RpcResult<{ method: string; values: Record<string, string | null> }>> {
  const k = ring()
  if (!k) return { ok: false, code: 'NOT_CONFIGURED', message: 'Home access cannot be shown yet. Call the office.' }
  const r = await withUser(uid, (c) => rpc<{ method: string; enc: Record<string, string> }>(c, 'reveal_access', [shiftId, ip]))
  if (!r.ok) return r
  const values: Record<string, string | null> = {}
  for (const [f, v] of Object.entries(r.data.enc)) {
    try {
      values[f] = decrypt(v, k)
    } catch {
      values[f] = null
    }
  }
  return { ok: true, data: { method: r.data.method, values } }
}
