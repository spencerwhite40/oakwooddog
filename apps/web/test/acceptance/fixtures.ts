import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'

/**
 * Shared setup for the `pnpm verify:all` acceptance scenarios (plan section L). Every scenario drives the real
 * server code: server actions and loaders, lib jobs, the /api route handlers called with Request objects, and the
 * SQL functions, on this file's own copy of the migrated database. No browser, no outside service: Stripe is the
 * in-memory fake, mail and texts go to the dev outboxes, push to the fake outbox.
 *
 * A cookie jar stands in for next/headers so server actions see a dev sign-in. Jobs that take `now` get a
 * controllable clock; SQL functions that read the database clock (claim, arrive, the no-show and unclaimed
 * sweeps) are moved through time by moving the shift instead.
 */
const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': `10.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}.9` }),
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

export const ACCESS_KEY = Buffer.alloc(32, 7).toString('base64')
process.env.DEV_AUTH = '1'
process.env.CRON_SECRET = 'test-cron-secret-0123456789'
process.env.ADMIN_ONCALL_PHONE = '+15135550199'
process.env.ACCESS_KEY = ACCESS_KEY
process.env.ACCESS_KEY_ID = 'k1'
export const UPLOADS = mkdtempSync(join(tmpdir(), 'opc-acceptance-'))
process.env.LOCAL_UPLOAD_DIR = UPLOADS
delete process.env.SUPABASE_URL
delete process.env.SUPABASE_SERVICE_ROLE_KEY

const { db, withService } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { devTokens } = await import('@/lib/walkerToken')
const { addLocalDays, localDate, weekdayOf, zonedToUtc } = await import('@opc/core')
const { seedAdmin } = await import('@opc/db')
const { fakeStripe } = await import('@/lib/stripe')

export const TZ = 'America/New_York'
export const HOME = { lat: 39.7181, lng: -84.1766 }
export const q = async (text: string, args: unknown[] = []) => (await db().query(text, args)).rows
export const one = async (text: string, args: unknown[] = []) => (await q(text, args))[0]
export const stripe = () => fakeStripe()

export function signIn(uid: string | null) {
  jar.clear()
  if (uid) jar.set(DEV_COOKIE, signDev(uid))
}

export async function redirectOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}

/** FormData from a plain object; arrays become repeated fields. */
export function fd(o: Record<string, string | string[]>): FormData {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x)
  return f
}

export const dayFromToday = (days: number) => addLocalDays(localDate(new Date(), TZ), days)
export const at = (date: string, time: string) => zonedToUtc(date, time, TZ)
export const hours = (h: number) => h * 3_600_000
export const addMs = (d: Date, ms: number) => new Date(d.getTime() + ms)
/** The first local date on or after `from` that falls on `weekday` (0 Sunday). */
export function onOrAfter(from: string, weekday: number) {
  let d = from
  while (weekdayOf(d) !== weekday) d = addLocalDays(d, 1)
  return d
}

export type OwnerSession = { userId: string; role: 'owner'; status: 'active'; email: string; firstName: string }
export type Owner = { id: string; household: string; dogs: string[]; session: OwnerSession }

/** An owner with intake complete and `dogs` ready dogs (3 photos and a vaccine record each), 0.4 miles out. */
export async function readyOwner(opts: { dogs?: number; weightLb?: number; first?: string } = {}): Promise<Owner> {
  const email = `${randomUUID()}@example.test`
  const first = opts.first ?? 'Olive'
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { first_name: first, role: 'owner' }]))[0].id as string
  await q(`update public.profiles set status = 'active', phone = '5135550100' where id = $1`, [id])
  const household = (
    await q(
      `update public.households set address1 = '1 Oak Ave', city = 'Oakwood', state = 'OH', zip = '45419', lat = $2, lng = $3,
         in_service_area = true, distance_miles_from_oakwood = 0.4 where owner_id = $1 returning id`,
      [id, HOME.lat, HOME.lng],
    )
  )[0].id as string
  await q(
    `insert into public.intake_progress (household_id, step, completed_steps, completed_at, agreements_accepted_at, agreement_versions)
     values ($1, 8, '{1,2,3,4,5,6,7,8}', now(), now(), '{"ownerTerms":1}')
     on conflict (household_id) do update set completed_at = now(), agreements_accepted_at = now(), agreement_versions = '{"ownerTerms":1}'`,
    [household],
  )
  const dogs: string[] = []
  for (let i = 0; i < (opts.dogs ?? 1); i++) {
    const dog = (await q(`insert into public.dogs (household_id, name, weight_lb) values ($1, $2, $3) returning id`, [household, `Biscuit${i || ''}`, opts.weightLb ?? 40]))[0].id as string
    for (let p = 0; p < 3; p++) await q(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2)`, [dog, `${household}/${dog}/p${p}.jpg`])
    await q(`insert into public.dog_files (dog_id, kind, path) values ($1, 'vaccine_record', $2)`, [dog, `${household}/${dog}/v.pdf`])
    dogs.push(dog)
  }
  return { id, household, dogs, session: { userId: id, role: 'owner', status: 'active', email, firstName: first } }
}

/** Saves a test card through the same path the billing page uses. */
export async function saveCard(o: { session: OwnerSession }, number = '4242424242424242') {
  const { beginCardSetup, confirmTestCard } = await import('@/server/payments')
  const si = await beginCardSetup(o.session)
  if (!si.ok) throw new Error(si.message)
  const r = await confirmTestCard(o.session, { setupIntentId: si.data.setupIntentId, number, expMonth: 12, expYear: 2034, cvc: '123', makeDefault: true })
  if (!r.ok) throw new Error(r.message)
  return r.data
}

/** An approved, trained walker near Oakwood, free 6:00 to 22:00 every day unless `available` is false. */
export async function newWalker(opts: { available?: boolean; first?: string; home?: { lat: number; lng: number } } = {}): Promise<string> {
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

/** An open 30-minute one-off walk at `start` (price $28, posted $20/hr for 35 walker minutes). */
export async function shiftAt(hh: string, dogs: string[], start: Date, extra: Record<string, unknown> = {}): Promise<string> {
  const row: Record<string, unknown> = {
    household_id: hh,
    service_id: (await q(`select id from public.services where code = 'walk30'`))[0].id,
    tier: 'one_off',
    scheduled_start: start.toISOString(),
    duration_min: 30,
    walker_minutes: 35,
    dog_ids: dogs,
    dog_count: dogs.length,
    max_size_class: 'medium',
    customer_price_cents: 2800,
    posted_pay_cents: 1167,
    posted_rate_cents_per_hr: 2000,
    ...extra,
  }
  const keys = Object.keys(row)
  return (await q(`insert into public.shifts (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, Object.values(row)))[0].id as string
}

/** Claims a walk through the real claim path, as the board would. */
export async function claimAs(walker: string, shift: string) {
  return withService(async (c) => (await c.query(`select public.claim_shift_internal($1, $2, 'board') as r`, [shift, walker])).rows[0].r)
}

export async function balance(household: string): Promise<number> {
  return Number((await q(`select public.credit_balance($1) b`, [household]))[0].b)
}

export const outbox = (userId: string, kind?: string) =>
  q(`select kind, data from public.notification_outbox where user_id = $1 ${kind ? 'and kind = $2' : ''} order by id`, kind ? [userId, kind] : [userId])

// ---------- walker app API ----------

type Handler = (req: Request, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>
export type CallOpts = { token?: string | null; body?: unknown; raw?: Uint8Array; key?: string; id?: string; query?: string; method?: string; cookieUid?: string }

/** Calls a route handler the way the phone app does: bearer token, JSON body, idempotency key. */
export async function call(h: unknown, o: CallOpts = {}) {
  const headers = new Headers()
  if (o.token) headers.set('authorization', `Bearer ${o.token}`)
  if (o.key) headers.set('idempotency-key', o.key)
  let body: BodyInit | undefined
  if (o.raw) {
    body = new Blob([new Uint8Array(o.raw)])
    headers.set('content-type', 'image/jpeg')
  } else if (o.body !== undefined) {
    body = JSON.stringify(o.body)
    headers.set('content-type', 'application/json')
  }
  const req = new Request(`http://localhost/api/x${o.query ?? ''}`, { method: o.method ?? (body ? 'POST' : 'GET'), headers, body })
  const res = await (h as Handler)(req, { params: Promise.resolve({ id: o.id ?? '' }) })
  const text = await res.text()
  let json: { ok: boolean; code?: string; message?: string; data?: any } = { ok: false }
  try {
    json = JSON.parse(text)
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text }
}
export const tok = (uid: string) => devTokens(uid).accessToken
export const key = () => randomUUID().replace(/-/g, '')
export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])

/** Every key and value inside a JSON value, flattened, for "this never appears" checks. */
export function walkJson(v: unknown, path = '$', out: { path: string; key: string; value: unknown }[] = []) {
  if (Array.isArray(v)) v.forEach((x, i) => walkJson(x, `${path}[${i}]`, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
    out.push({ path: `${path}.${k}`, key: k, value: x })
    walkJson(x, `${path}.${k}`, out)
  }
  return out
}

// ---------- a seeded pay week ----------

/** A walker whose Stripe Express account is set up, through the same fake calls the app uses. */
export async function payableWalker(first = 'Payee') {
  const w = await newWalker({ first })
  const { id } = await fakeStripe().createConnectAccount({ walkerId: w, email: null })
  fakeStripe().completeOnboarding(id)
  await q(`update public.walker_profiles set stripe_connect_id = $2, payouts_enabled = true, stripe_details_submitted = true where user_id = $1`, [w, id])
  return { w, acct: id }
}

export type SeedWalk = { walker: string; day: string; time: string; service?: 'walk30' | 'walk60'; rate?: number; dogs?: number }

/**
 * Walks that really happened (claimed at the posted pay, walked through every SQL step, dropped off with a
 * payout line), then moved back to a past local day so they fall in a closed pay week.
 */
export async function seedWalks(owner: Owner, walks: SeedWalk[]): Promise<string[]> {
  const ids: string[] = []
  for (const s of walks) {
    const long = s.service === 'walk60'
    const rate = s.rate ?? 2000
    const minutes = long ? 65 : 35
    const dogs = owner.dogs.slice(0, s.dogs ?? 1)
    const price = (long ? 4500 : 2800) + (dogs.length - 1) * (long ? 1200 : 800)
    const id = await shiftAt(owner.household, dogs, new Date(Date.now() + 30 * 3_600_000), {
      service_id: (await one(`select id from public.services where code = $1`, [s.service ?? 'walk30'])).id,
      duration_min: long ? 60 : 30,
      walker_minutes: minutes,
      customer_price_cents: price,
      posted_rate_cents_per_hr: rate,
      posted_pay_cents: Math.round((rate * minutes) / 60),
    })
    const c = await claimAs(s.walker, id)
    if (!c.ok) throw new Error(`claim failed: ${c.code}`)
    await walkThrough(id, s.walker, dogs)
    const start = at(s.day, s.time)
    await q(
      `update public.shifts set scheduled_start = $2, claimed_at = $2::timestamptz - interval '2 days', arrived_at = $2, walk_started_at = $2, halfway_done_at = $2::timestamptz + interval '15 minutes',
         returned_at = $2::timestamptz + make_interval(mins => walker_minutes - 5), dropoff_at = $2::timestamptz + make_interval(mins => walker_minutes), completed_at = $2::timestamptz + make_interval(mins => walker_minutes)
       where id = $1`,
      [id, start],
    )
    await q(`update public.payout_lines set earned_on = $2 where shift_id = $1`, [id, s.day])
    ids.push(id)
  }
  return ids
}

// ---------- a whole walk through the walker's SQL steps ----------

export type Step = 'claimed' | 'arrived' | 'walking' | 'halfway' | 'returned' | 'complete'
const STEPS: Step[] = ['claimed', 'arrived', 'walking', 'halfway', 'returned', 'complete']

async function must(p: Promise<{ ok: boolean; message?: string }>) {
  const r = await p
  if (!r.ok) throw new Error(r.message)
  return r
}

/** Runs a walk through claim, arrive, points, start, halfway, return and drop-off, as the walker app would. */
export async function walkThrough(shiftId: string, walker: string, dogs: string[], until: Step = 'complete') {
  const { rpc } = await import('../../../../packages/db/test/helpers')
  const upTo = (s: Step) => STEPS.indexOf(s) <= STEPS.indexOf(until)
  await q(`update public.shifts set scheduled_start = now() + interval '5 minutes' where id = $1`, [shiftId])
  const st = (await q(`select state from public.shifts where id = $1`, [shiftId]))[0].state
  if (st === 'open') await must(rpc(walker, 'claim_shift', [shiftId, 'board']))
  if (!upTo('arrived')) return
  if (st !== 'arrived') await must(rpc(walker, 'mark_arrived', [shiftId, HOME.lat, HOME.lng, false]))
  const t0 = Date.now() + 1000
  const pts = [0, 1, 2, 3].map((i) => ({ lat: HOME.lat + i * 0.0005, lng: HOME.lng + i * 0.0004, accuracy_m: 6, recorded_at: new Date(t0 + i * 1000).toISOString() }))
  await must(rpc(walker, 'post_location_points', [shiftId, JSON.stringify(pts)]))
  if (!upTo('walking')) return
  await must(rpc(walker, 'mark_walk_started', [shiftId, false]))
  if (!upTo('halfway')) return
  await must(rpc(walker, 'submit_halfway', [shiftId, `${shiftId}/halfway.jpg`, 'Sniffed every tree.']))
  if (!upTo('returned')) return
  await must(rpc(walker, 'mark_returned', [shiftId]))
  if (!upTo('complete')) return
  const ratings = dogs.map((d) => ({ dog_id: d, stars: 5, tags: ['calm'], note: 'Lovely on the leash.' }))
  await must(rpc(walker, 'submit_dropoff', [shiftId, `${shiftId}/dropoff.jpg`, 'Water bowl filled. Happy pup.', JSON.stringify(ratings)]))
}

// ---------- figures for the verify:all table ----------

/**
 * A figure a scenario reports (a timing, a count, an average). Vitest does not print a passing test's console
 * output here, so each figure is also appended, one JSON line per figure, to $OPC_ACCEPTANCE_NOTES when
 * `pnpm verify:all` sets it; the script prints them under its table. Figures never fail a test.
 */
export function note(tag: string, data: Record<string, unknown>) {
  console.info(`[${tag}] ${JSON.stringify(data)}`)
  const file = process.env.OPC_ACCEPTANCE_NOTES
  if (!file) return
  mkdirSync(join(file, '..'), { recursive: true })
  appendFileSync(file, `${JSON.stringify({ tag, ...data })}\n`)
}
