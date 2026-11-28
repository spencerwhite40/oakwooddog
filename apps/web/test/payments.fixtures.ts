import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'

/**
 * Shared setup for the payments, booking, plans, billing, webhook and credit tests. Everything runs on the
 * in-memory Stripe fake (test/setup.ts removes STRIPE_SECRET_KEY) and the throwaway test database.
 */
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
  headers: async () => new Headers(),
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT:${to}`), { digest: `NEXT_REDIRECT;${to}` })
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

const { db, withService } = await import('@/lib/db')
const { fakeStripe } = await import('@/lib/stripe')

export const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows

export const HOME = { lat: 39.7181, lng: -84.1766 }

export type Owner = {
  id: string
  household: string
  dogs: string[]
  session: { userId: string; role: 'owner'; status: 'active'; email: string; firstName: string }
}

/** An owner with intake complete and `dogs` ready dogs (3 photos and a vaccine record each). */
export async function readyOwner(opts: { dogs?: number; ready?: boolean; intake?: boolean; name?: string; photos?: number; vaccine?: boolean } = {}): Promise<Owner> {
  const email = `${randomUUID()}@example.test`
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Olive","role":"owner"}') returning id`, [email]))[0].id as string
  await q(`update public.profiles set status = 'active' where id = $1`, [id])
  const household = (
    await q(
      `update public.households set address1 = '1 Oak Ave', city = 'Oakwood', state = 'OH', zip = '45419', lat = $2, lng = $3,
         in_service_area = true, distance_miles_from_oakwood = 0.4 where owner_id = $1 returning id`,
      [id, HOME.lat, HOME.lng],
    )
  )[0].id as string
  if (opts.intake !== false) {
    await q(
      `insert into public.intake_progress (household_id, step, completed_steps, completed_at, agreements_accepted_at, agreement_versions)
       values ($1, 8, '{1,2,3,4,5,6,7,8}', now(), now(), '{"ownerTerms":1}')
       on conflict (household_id) do update set completed_at = now(), agreements_accepted_at = now(), agreement_versions = '{"ownerTerms":1}'`,
      [household],
    )
  }
  const dogs: string[] = []
  for (let i = 0; i < (opts.dogs ?? 1); i++) {
    const dog = (await q(`insert into public.dogs (household_id, name, weight_lb) values ($1, $2, 40) returning id`, [household, `${opts.name ?? 'Biscuit'}${i || ''}`]))[0].id as string
    const photos = opts.photos ?? (opts.ready === false ? 0 : 3)
    for (let p = 0; p < photos; p++) await q(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2)`, [dog, `${dog}/p${p}.jpg`])
    if (opts.vaccine ?? opts.ready !== false) await q(`insert into public.dog_files (dog_id, kind, path) values ($1, 'vaccine_record', $2)`, [dog, `${dog}/v.pdf`])
    dogs.push(dog)
  }
  return { id, household, dogs, session: { userId: id, role: 'owner', status: 'active', email, firstName: 'Olive' } }
}

const madeWalkers: string[] = []

/** An approved walker near Oakwood who is free every day from 6:00 to 22:00 local time. */
export async function freeWalker(): Promise<string> {
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Wally","role":"walker"}') returning id`, [`${randomUUID()}@example.test`]))[0].id as string
  await q(`update public.profiles set status = 'active' where id = $1`, [id])
  await q(
    `update public.walker_profiles set approved_at = now(), agreement_version = 1, agreement_signed_at = now(),
       training_completed_at = now(), training_version = 1, home_lat = 39.7175, home_lng = -84.1700 where user_id = $1`,
    [id],
  )
  for (let wd = 0; wd < 7; wd++) await q(`insert into public.availability (walker_id, weekday, start_local_time, end_local_time) values ($1, $2, '06:00', '22:00')`, [id, wd])
  madeWalkers.push(id)
  return id
}

/**
 * All web test files share one database and run in sequence. This takes the walkers this file made
 * out of the pool, so later files see the walker supply they expect. Call it in afterAll.
 */
export async function retireWalkers() {
  if (madeWalkers.length) await q(`update public.walker_profiles set paused = true where user_id = any($1)`, [madeWalkers.splice(0)])
}

/** Empties the holidays table for date-exact price checks, and returns a function that puts the rows back. */
export async function clearHolidays(): Promise<() => Promise<void>> {
  const rows = await q(`delete from public.holidays returning *`)
  return async () => {
    await q(`delete from public.holidays`)
    if (rows.length) await q(`insert into public.holidays select * from jsonb_populate_recordset(null::public.holidays, $1::jsonb)`, [JSON.stringify(rows)])
  }
}

/** Takes every walker out of the pool so G1 refuses, and returns a function that puts them back. */
export async function noWalkers(): Promise<() => Promise<void>> {
  const ids = (await q(`update public.walker_profiles set paused = true where not paused returning user_id`)).map((r) => r.user_id as string)
  return async () => {
    await q(`update public.walker_profiles set paused = false where user_id = any($1)`, [ids])
  }
}

export const stripe = () => fakeStripe()

/** Saves a test card for the owner through the same path the billing page uses. */
export async function saveCard(o: Owner, number = '4242424242424242') {
  const { beginCardSetup, confirmTestCard } = await import('@/server/payments')
  const si = await beginCardSetup(o.session)
  if (!si.ok) throw new Error(si.message)
  const r = await confirmTestCard(o.session, { setupIntentId: si.data.setupIntentId, number, expMonth: 12, expYear: 2034, cvc: '123', makeDefault: true })
  if (!r.ok) throw new Error(r.message)
  return r.data
}

export async function grantCredit(household: string, cents: number) {
  await withService((c) => c.query(`select public.grant_credit($1, $2, 'goodwill', null, null, 'test', null)`, [household, cents]))
}

export async function balance(household: string): Promise<number> {
  return Number((await q(`select public.credit_balance($1) b`, [household]))[0].b)
}

/** A local date and time in Oakwood as a Date. */
export async function at(date: string, time: string) {
  const { zonedToUtc } = await import('@opc/core')
  return zonedToUtc(date, time, 'America/New_York')
}
