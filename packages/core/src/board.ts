/** Open board filters and sorting (W-03). Shared by the walker web pages and, later, the walker app. */
import type { ServiceCode, SizeClass } from '@opc/config'
import { sizeClasses } from '@opc/config'
import { localDate } from './time'

export type BoardRow = {
  id: string
  serviceCode: string
  start: Date
  rateCentsPerHr: number
  payCents: number
  distanceMiles: number | null
  maxSizeClass: SizeClass
}

export const boardSorts = ['soonest', 'pay', 'distance'] as const
export type BoardSort = (typeof boardSorts)[number]

export type BoardQuery = {
  /** Local YYYY-MM-DD. */
  day?: string
  service?: ServiceCode
  maxMiles?: number
  /** Largest dog size the walker wants to see. */
  maxSize?: SizeClass
  sort: BoardSort
}

const rank = (s: SizeClass) => sizeClasses.indexOf(s)

export function filterBoard<R extends BoardRow>(rows: readonly R[], q: BoardQuery, tz: string): R[] {
  return rows.filter(
    (r) =>
      (!q.day || localDate(r.start, tz) === q.day) &&
      (!q.service || r.serviceCode === q.service) &&
      (q.maxMiles == null || (r.distanceMiles != null && r.distanceMiles <= q.maxMiles)) &&
      (!q.maxSize || rank(r.maxSizeClass) <= rank(q.maxSize)),
  )
}

export function sortBoard<R extends BoardRow>(rows: readonly R[], sort: BoardSort): R[] {
  const soonest = (a: R, b: R) => a.start.getTime() - b.start.getTime() || (a.id < b.id ? -1 : 1)
  const out = [...rows]
  if (sort === 'pay') out.sort((a, b) => b.rateCentsPerHr - a.rateCentsPerHr || b.payCents - a.payCents || soonest(a, b))
  else if (sort === 'distance') out.sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity) || soonest(a, b))
  else out.sort(soonest)
  return out
}

export function boardView<R extends BoardRow>(rows: readonly R[], q: BoardQuery, tz: string): R[] {
  return sortBoard(filterBoard(rows, q, tz), q.sort)
}
