import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'

/**
 * Shared setup for the admin operations tests (schedule, incidents, weather holds, tasks). A cookie jar
 * stands in for next/headers so server actions see a dev sign-in; everything else is the real database.
 */
const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.9.9.9' }),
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
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
process.env.DEV_AUTH = '1'
process.env.CRON_SECRET = 'test-cron-secret-0123456789'
process.env.ADMIN_ONCALL_PHONE = '+15135550199'

const { db, withService } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { addLocalDays, localDate, zonedToUtc } = await import('@opc/core')
const { seedAdmin } = await import('@opc/db')

export const TZ = 'America/New_York'
export const q = async (text: string, args: unknown[] = []) => (await db().query(text, args)).rows

export function signIn(uid: string | null) {
  jar.clear()
  if (uid) jar.set(DEV_COOKIE, signDev(uid))
}
export const bearer = (uid: string) => `Bearer ${signDev(uid)}`

export async function redirectOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}

export async function newAdmin(phone: string | null = null): Promise<string> {
  const c = await db().connect()
  try {
    const id = (await seedAdmin(c, `${randomUUID()}@example.test`, 'a-long-enough-password')).id
    if (phone) await c.query(`update public.profiles set phone = $2 where id = $1`, [id, phone])
    return id
  } finally {
    c.release()
  }
}

/** An owner with one dog at a home in Oakwood, in `zip`. */
export async function newOwner(zip = '45419', first = 'Olive') {
  const owner = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [`${randomUUID()}@example.test`, { first_name: first, role: 'owner' }]))[0].id as string
  await q(`update public.profiles set status = 'active', phone = '5135550100' where id = $1`, [owner])
  const hh = (
    await q(
      `update public.households set address1 = '1 Oak Ave', city = 'Oakwood', state = 'OH', zip = $2, lat = 39.7181, lng = -84.1766,
         in_service_area = true, distance_miles_from_oakwood = 0.4 where owner_id = $1 returning id`,
      [owner, zip],
    )
  )[0].id as string
  const dog = (await q(`insert into public.dogs (household_id, name, weight_lb) values ($1, 'Biscuit', 40) returning id`, [hh]))[0].id as string
  return { owner, hh, dog }
}

/** An approved walker near Oakwood. `available` adds 6:00 to 22:00 every day. */
export async function newWalker(opts: { available?: boolean; home?: { lat: number; lng: number }; first?: string } = {}): Promise<string> {
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [`${randomUUID()}@example.test`, { first_name: opts.first ?? 'Wally', role: 'walker' }]))[0].id as string
  await q(`update public.profiles set status = 'active', phone = '5135550111' where id = $1`, [id])
  const home = opts.home ?? { lat: 39.7175, lng: -84.17 }
  await q(
    `update public.walker_profiles set approved_at = now(), agreement_version = 1, agreement_signed_at = now(),
       training_completed_at = now(), training_version = 1, home_lat = $2, home_lng = $3 where user_id = $1`,
    [id, home.lat, home.lng],
  )
  if (opts.available !== false) {
    for (let wd = 0; wd < 7; wd++) await q(`insert into public.availability (walker_id, weekday, start_local_time, end_local_time) values ($1, $2, '06:00', '22:00')`, [id, wd])
  }
  return id
}

/** A local date `days` from today, Oakwood time. */
export const dayFromToday = (days: number) => addLocalDays(localDate(new Date(), TZ), days)
export const at = (date: string, time: string) => zonedToUtc(date, time, TZ)

/** An open 30-minute walk (price $28, posted $20/hr for 35 walker minutes) at a given instant. */
export async function shiftAt(hh: string, dog: string, start: Date, extra: Record<string, unknown> = {}): Promise<string> {
  const row: Record<string, unknown> = {
    household_id: hh,
    service_id: (await q(`select id from public.services where code = 'walk30'`))[0].id,
    tier: 'one_off',
    scheduled_start: start.toISOString(),
    duration_min: 30,
    walker_minutes: 35,
    dog_ids: [dog],
    dog_count: 1,
    max_size_class: 'medium',
    customer_price_cents: 2800,
    posted_pay_cents: 1167,
    posted_rate_cents_per_hr: 2000,
    ...extra,
  }
  const keys = Object.keys(row)
  return (await q(`insert into public.shifts (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, Object.values(row)))[0].id as string
}

/** Claims a walk for a walker through the real claim path. */
export async function claimAs(walker: string, shift: string) {
  return withService(async (c) => (await c.query(`select public.claim_shift_internal($1, $2, 'board') as r`, [shift, walker])).rows[0].r)
}

export const outboxRows = (kind: string) => q(`select user_id, audience, kind, data, dedupe_key, status from public.notification_outbox where kind = $1 order by id`, [kind])
export const audits = (entity: string, id: string) => q(`select actor_id, action, before, after, reason from public.audit_log where entity = $1 and entity_id = $2 order by id`, [entity, id])
