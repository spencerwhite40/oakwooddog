import { vi } from 'vitest'
import { zonedToUtc } from '@opc/core'
import { sql } from '../../../packages/db/test/helpers'

// Shared setup for the Phase 6 tests: the Next mocks, a dev session and a way to seed finished walks with
// their pay lines exactly as submit_dropoff writes them (kind 'shift', earned on the local date).

export const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.6.6.6' }),
}))
export class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to)
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { DEV_COOKIE, signDev } = await import('@/lib/auth')

export const signInAs = (uid: string) => {
  jar.clear()
  jar.set(DEV_COOKIE, signDev(uid))
}
export const fd = (o: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) f.append(k, v)
  return f
}
export const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}

const serviceIds = new Map<string, string>()
async function serviceId(code: string) {
  if (!serviceIds.has(code)) serviceIds.set(code, (await sql(`select id from public.services where code = $1`, [code])).rows[0].id)
  return serviceIds.get(code)!
}

export type Walk = {
  /** Local date the walk was on. */
  day: string
  payCents?: number
  priceCents?: number
  service?: string
  durationMin?: number
  walkerMinutes?: number
  distanceM?: number | null
  durationS?: number
  gpsGaps?: number
  manualArrival?: boolean
  lateMin?: number
  stars?: number
  tags?: string[]
  claimedHoursBefore?: number
  lockedRate?: number
  takeFloor?: boolean
  dogIds?: string[]
}

/** A finished walk, its summary, its pay line and (optionally) the owner's rating. */
export async function doneWalk(walker: string, home: { owner: string; hh: string; dog: string }, w: Walk): Promise<string> {
  const start = zonedToUtc(w.day, '12:00')
  const durationMin = w.durationMin ?? 30
  const walkerMinutes = w.walkerMinutes ?? durationMin + 5
  const dogs = w.dogIds ?? [home.dog]
  const pay = w.payCents ?? 1167
  const id = (
    await sql(
      `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class,
         customer_price_cents, state, walker_id, claimed_at, locked_pay_cents, locked_rate_cents_per_hr, arrived_at, walk_started_at, completed_at,
         manual_arrival, take_floor_applied)
       values ($1, $2, 'one_off', $3, $4, $5, $6, $7, 'medium', $8, 'complete', $9, $10, $11, $12, $13, $13, $14, $15, $16) returning id`,
      [
        home.hh,
        await serviceId(w.service ?? 'walk30'),
        start,
        durationMin,
        walkerMinutes,
        dogs,
        dogs.length,
        w.priceCents ?? 2800,
        walker,
        new Date(start.getTime() - (w.claimedHoursBefore ?? 48) * 3_600_000),
        pay,
        w.lockedRate ?? 2000,
        new Date(start.getTime() + (w.lateMin ?? 0) * 60_000),
        new Date(start.getTime() + walkerMinutes * 60_000),
        w.manualArrival ?? false,
        w.takeFloor ?? false,
      ],
    )
  ).rows[0].id as string
  if (w.distanceM !== null) {
    await sql(`insert into public.walk_summaries (shift_id, distance_m, duration_s, gps_gaps, manual_arrival) values ($1, $2, $3, $4, $5)`, [
      id,
      w.distanceM ?? 2000,
      w.durationS ?? durationMin * 60,
      w.gpsGaps ?? 0,
      w.manualArrival ?? false,
    ])
  }
  await sql(`insert into public.payout_lines (walker_id, shift_id, pay_cents, kind, earned_on) values ($1, $2, $3, 'shift', $4)`, [walker, id, pay, w.day])
  if (w.stars) {
    await sql(`insert into public.walker_ratings (shift_id, owner_id, walker_id, stars, tags) values ($1, $2, $3, $4, $5)`, [id, home.owner, walker, w.stars, w.tags ?? []])
  }
  return id
}

/** A deduction made on a local date (late release or no-show), as release_shift writes it. */
export async function deduction(walker: string, day: string, cents: number, reason = 'late_cancel', shiftId: string | null = null) {
  return (
    await sql(`insert into public.deductions (walker_id, shift_id, amount_cents, reason, created_at) values ($1, $2, $3, $4, $5) returning id`, [
      walker,
      shiftId,
      cents,
      reason,
      zonedToUtc(day, '15:00'),
    ])
  ).rows[0].id as string
}
