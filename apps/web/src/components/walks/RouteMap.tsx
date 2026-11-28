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

export function RouteMap({
  points,
  home,
  walker,
  label,
  className,
  emptyText = 'No route was recorded for this walk.',
}: {
  points: readonly LatLng[]
  home?: LatLng | null
  walker?: LatLng | null
  label: string
  className?: string
  emptyText?: string
}) {
  if (!points.length && !walker) {
    return (
      <div role="img" aria-label={label} className={cx('flex aspect-photo w-full flex-col items-center justify-center gap-sm rounded-card border border-default bg-page text-secondary', className)}>
        <Icon icon={MapPinned} size="bar" />
        <span className="text-small">{emptyText}</span>
      </div>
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
