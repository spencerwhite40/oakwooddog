import 'server-only'
import { z } from 'zod'
import { serviceCodes, sizeClasses, type Config, type SizeClass } from '@opc/config'
import { boardSorts, boardView, isPayRising, type BoardQuery, type BoardRow } from '@opc/core'
import { withUser, type Tx } from './db'

/**
 * W-03 open board. Rows come only from board_shifts(), which returns nothing until the walker is approved,
 * has signed the current agreement and passed current training, and never returns the street address,
 * access details, owner details or the customer price.
 */
export type BoardShift = BoardRow & {
  serviceName: string
  durationMin: number
  walkerMinutes: number
  dogCount: number
  dogSizes: SizeClass[]
  area: string
  favorite: boolean
  version: number
  ratingAvg: number | null
  ratingCount: number
  recentNotes: string[]
  biteHistory: boolean
  reactiveTo: string[]
  rising: boolean
  /** Rate when first posted; the card shows the rise since then. */
  firstRateCentsPerHr: number | null
}

export async function readBoard(c: Tx, cfg: Config, now = new Date()): Promise<BoardShift[]> {
  const rows = (await c.query(`select * from public.board_shifts()`)).rows
  return rows.map((r) => {
    const start = new Date(r.scheduled_start)
    return {
      id: r.id,
      serviceCode: r.service_code,
      serviceName: r.service_name,
      start,
      durationMin: r.duration_min,
      walkerMinutes: r.walker_minutes,
      dogCount: r.dog_count,
      maxSizeClass: r.max_size_class,
      dogSizes: r.dog_sizes,
      rateCentsPerHr: r.posted_rate_cents_per_hr,
      payCents: r.posted_pay_cents,
      distanceMiles: r.distance_miles == null ? null : Number(r.distance_miles),
      area: r.area,
      favorite: r.favorite,
      version: r.version,
      ratingAvg: r.rating_avg == null ? null : Number(r.rating_avg),
      ratingCount: r.rating_count,
      recentNotes: r.recent_notes,
      biteHistory: r.bite_history,
      reactiveTo: r.reactive_to,
      rising: isPayRising(r.posted_rate_cents_per_hr, start, now, cfg),
      firstRateCentsPerHr: r.first_rate_cents_per_hr,
    }
  })
}

export const loadBoard = (uid: string, cfg: Config, now = new Date()) => withUser(uid, (c) => readBoard(c, cfg, now))

/** The board's filter form, read from the query string. Anything unknown is ignored. */
const queryShape = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  service: z.enum(serviceCodes).optional().catch(undefined),
  miles: z.coerce.number().min(0.5).max(25).optional().catch(undefined),
  size: z.enum(sizeClasses).optional().catch(undefined),
  sort: z.enum(boardSorts).catch('soonest').default('soonest'),
})

export function parseBoardQuery(params: Record<string, string | string[] | undefined>): BoardQuery {
  const one = (k: string) => {
    const v = params[k]
    return (Array.isArray(v) ? v[0] : v) || undefined
  }
  const q = queryShape.parse({ day: one('day'), service: one('service'), miles: one('miles'), size: one('size'), sort: one('sort') })
  return { day: q.day, service: q.service, maxMiles: q.miles, maxSize: q.size, sort: q.sort }
}

export function viewBoard(rows: BoardShift[], q: BoardQuery, cfg: Config): BoardShift[] {
  return boardView(rows, q, cfg.timezone)
}

/** P-30: after a lost claim, the next best open shifts (soonest first, the lost one left out). */
export function nextBest(rows: BoardShift[], exclude: string, n = 3): BoardShift[] {
  return rows.filter((r) => r.id !== exclude).slice(0, n)
}
