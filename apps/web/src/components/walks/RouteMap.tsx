import { MapPinned } from 'lucide-react'
import { Icon, cx } from '@opc/ui'

/**
 * G-07 without a map provider: the stored route drawn as an SVG line over a plain panel, with the home pin
 * and the walker's position as a gold dot. No tiles and no outside service (there is no Mapbox key yet), so
 * it works offline and in tests. Coordinates are projected flat, which is exact enough at walk scale.
 */

export type LatLng = { lat: number; lng: number }
const W = 400
const H = 300
const PAD = 24

export function projectRoute(points: readonly LatLng[], extra: readonly (LatLng | null | undefined)[] = []) {
  const all = [...points, ...extra.filter((p): p is LatLng => !!p)]
  if (!all.length) return { line: '', at: () => null as { x: number; y: number } | null }
  const midLat = all.reduce((s, p) => s + p.lat, 0) / all.length
  const k = Math.cos((midLat * Math.PI) / 180)
  const xs = all.map((p) => p.lng * k)
  const ys = all.map((p) => p.lat)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const span = Math.max(maxX - minX, (maxY - minY) * (W / H), 1e-6)
  const scale = (W - 2 * PAD) / span
  const offX = (W - (maxX - minX) * scale) / 2
  const offY = (H - (maxY - minY) * scale) / 2
  const at = (p: LatLng | null | undefined) => (p ? { x: offX + (p.lng * k - minX) * scale, y: H - (offY + (p.lat - minY) * scale) } : null)
  const line = points
    .map((p) => at(p)!)
    .map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`)
    .join(' ')
  return { line, at }
}

/** Google's encoded polyline (precision 5), which the Mapbox Static Images API takes for a path overlay. */
export function encodePolyline(points: readonly LatLng[]): string {
  let out = ''
  let pLat = 0
  let pLng = 0
  const enc = (n: number) => {
    let v = n < 0 ? ~(n << 1) : n << 1
    let s = ''
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
      v >>= 5
    }
    return s + String.fromCharCode(v + 63)
  }
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5)
    const lng = Math.round(p.lng * 1e5)
    out += enc(lat - pLat) + enc(lng - pLng)
    pLat = lat
    pLng = lng
  }
  return out
}

/** At most `max` points, evenly spaced, always keeping the first and the last. */
export function thinRoute(points: readonly LatLng[], max = 120): LatLng[] {
  if (points.length <= max) return [...points]
  const step = (points.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]!)
}

/**
 * A street map image of the route from Mapbox's Static Images API, used once MAPBOX_PUBLIC_TOKEN is set.
 * Mapbox draws the line and the pins itself, so nothing has to line up with our own projection.
 */
export function staticMapUrl(token: string, points: readonly LatLng[], home?: LatLng | null, walker?: LatLng | null): string {
  const f = (n: number) => n.toFixed(5)
  const overlays: string[] = []
  const route = thinRoute(points)
  if (route.length > 1) overlays.push(`path-4+1b2a4a-0.9(${encodeURIComponent(encodePolyline(route))})`)
  if (home) overlays.push(`pin-s-home+1b2a4a(${f(home.lng)},${f(home.lat)})`)
  if (route[0]) overlays.push(`pin-s+ffffff(${f(route[0].lng)},${f(route[0].lat)})`)
  if (walker) overlays.push(`pin-l-dog-park+c9a14a(${f(walker.lng)},${f(walker.lat)})`)
  return `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${overlays.join(',')}/auto/800x600@2x?padding=48&logo=false&access_token=${encodeURIComponent(token)}`
}

export function RouteMap({
  points,
  home,
  walker,
  label,
  className,
  emptyText = 'No route was recorded for this walk.',
  mapToken,
}: {
  points: readonly LatLng[]
  home?: LatLng | null
  walker?: LatLng | null
  label: string
  className?: string
  emptyText?: string
  /** MAPBOX_PUBLIC_TOKEN. With it the route sits on a real street map; without it, the plain drawing below. */
  mapToken?: string | null
}) {
  if (!points.length && !walker) {
    return (
      <div role="img" aria-label={label} className={cx('flex aspect-photo w-full flex-col items-center justify-center gap-sm rounded-card border border-default bg-page text-secondary', className)}>
        <Icon icon={MapPinned} size="bar" />
        <span className="text-small">{emptyText}</span>
      </div>
    )
  }
  if (mapToken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a remote static map, sized by the frame
      <img
        src={staticMapUrl(mapToken, points, home, walker)}
        alt={label}
        className={cx('aspect-photo w-full rounded-card border border-default bg-page object-cover', className)}
      />
    )
  }
  const { line, at } = projectRoute(points, [home, walker])
  const h = at(home)
  const w = at(walker)
  const start = points.length ? at(points[0]) : null
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className={cx('aspect-photo w-full rounded-card border border-default bg-page', className)}>
      {line ? <polyline points={line} fill="none" className="stroke-text-primary" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {start ? <circle cx={start.x} cy={start.y} r={5} className="fill-bg-surface stroke-text-primary" strokeWidth={2} /> : null}
      {h ? (
        <g>
          <rect x={h.x - 8} y={h.y - 8} width={16} height={16} rx={3} className="fill-text-primary" />
          <text x={h.x} y={h.y - 14} textAnchor="middle" className="fill-text-primary text-caption">
            Home
          </text>
        </g>
      ) : null}
      {w ? <circle cx={w.x} cy={w.y} r={9} className="fill-accent stroke-bg-surface" strokeWidth={3} /> : null}
    </svg>
  )
}
