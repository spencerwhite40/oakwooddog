import { createHash } from 'node:crypto'
import type pg from 'pg'
import { defaults } from '@opc/config'
import { defaultHolidays } from '@opc/core'
import { encrypt, type Keyring } from '@opc/core/crypto'

/**
 * WP-0.6 seed. Every row is obviously fake ("Test Owner 01", 555-01xx phones) and every id is derived from a
 * name, so running it twice changes nothing. Run with `pnpm --filter @opc/db seed` against a local or staging
 * database, never production.
 */

/** Stable UUID from a label (name-based, RFC 4122 layout). */
export function seedId(label: string): string {
  const h = createHash('sha1').update(`opc-seed:${label}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`
}

/** Fake addresses and coordinates in and around Oakwood, Ohio. */
const STREETS = ['Oakwood Ave', 'Far Hills Ave', 'Shafor Blvd', 'Harman Ave', 'Volusia Ave', 'Peach Orchard Ave']
const CENTER = { lat: 39.7231, lng: -84.1741 }
const WEIGHTS = [12, 18, 25, 35, 45, 55, 65, 75, 95, 110]
const BREEDS = ['Beagle', 'Labrador mix', 'Corgi', 'Golden Retriever', 'Great Dane', 'Terrier mix', 'Boxer', 'Poodle']
const STATES = ['open', 'claimed', 'arrived', 'walking', 'dropping_off', 'complete', 'cancelled', 'no_show'] as const

export type SeedCounts = { users: number; dogs: number; shifts: number }

export type SeedOptions = {
  /** Encrypts the fake access codes. Without it, households use "owner at home" and store no codes. */
  keyring?: Keyring
  /** Creates an auth user and returns its id. Defaults to inserting into auth.users (local database only). */
  createAuthUser?: (u: { id: string; email: string; meta: Record<string, string> }) => Promise<void>
  now?: Date
}

const pad = (n: number) => String(n).padStart(2, '0')

export async function seed(db: pg.ClientBase, opts: SeedOptions = {}): Promise<SeedCounts> {
  const now = opts.now ?? new Date()
  const createAuthUser =
    opts.createAuthUser ??
    (async (u) => {
      await db.query(
        `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3) on conflict (id) do nothing`,
        [u.id, u.email, u.meta],
      )
    })

  // Catalog from config.
  const services = (await db.query(`select id, code from public.services`)).rows as { id: string; code: keyof typeof defaults.prices }[]
  for (const s of services) {
    const p = defaults.prices[s.code]
    await db.query(
      `insert into public.price_tiers (service_id, tier, base_cents, extra_dog_cents) values ($1, 'one_off', $2, $3), ($1, 'recurring', $4, $5)
       on conflict (service_id, tier) do nothing`,
      [s.id, p.oneOff, p.extraDogOneOff, p.recurring, p.extraDogRecurring],
    )
  }
  const sc = defaults.surcharges
  await db.query(
    `insert into public.surcharge_rules (code, amount_cents) values ('same_day', $1), ('holiday', $2), ('out_of_area', $3) on conflict (code) do nothing`,
    [sc.sameDayCents, sc.holidayCents, sc.outOfAreaCents],
  )
  const year = Number(now.toISOString().slice(0, 4))
  for (const h of [...defaultHolidays(year), ...defaultHolidays(year + 1)]) {
    await db.query(`insert into public.holidays (date, name) values ($1, $2) on conflict (date) do nothing`, [h.date, h.name])
  }

  const user = async (label: string, role: 'owner' | 'walker', first: string, last: string, phoneN: number) => {
    const id = seedId(label)
    await createAuthUser({
      id,
      email: `${label}@seed.oakwoodpetcare.test`,
      meta: { role, first_name: first, last_name: last, phone: `555-01${pad(phoneN)}` },
    })
    await db.query(`update public.profiles set demo = true where id = $1`, [id])
    return id
  }

  // Admin
  const admin = await user('admin', 'owner', 'Test', 'Admin', 0)
  await db.query(`update public.profiles set role = 'admin' where id = $1 and role <> 'admin'`, [admin])

  // Walkers: 4 approved, 1 pending, 1 deactivated.
  const walkers: string[] = []
  for (let i = 1; i <= 6; i++) {
    const id = await user(`walker-${pad(i)}`, 'walker', 'Test', `Walker ${pad(i)}`, 10 + i)
    walkers.push(id)
    await db.query(
      `update public.walker_profiles set bio = 'Seed walker', demo = true, home_lat = $2, home_lng = $3,
         is_oakwood_resident = $4, max_dogs = 2 where user_id = $1`,
      [id, CENTER.lat + i * 0.002, CENTER.lng - i * 0.002, i % 2 === 0],
    )
    if (i <= 4 || i === 6) {
      await db.query(
        `update public.walker_profiles set approved_at = coalesce(approved_at, $2), approved_by = $3, agreement_version = 1,
           agreement_signed_at = coalesce(agreement_signed_at, $2), training_completed_at = coalesce(training_completed_at, $2),
           training_version = 1, background_check_date = ($2::timestamptz)::date, background_check_result = 'clear (seed)'
         where user_id = $1`,
        [id, new Date(now.getTime() - 30 * 86400_000), admin],
      )
      await db.query(`update public.profiles set status = 'active' where id = $1 and status = 'pending'`, [id])
    }
  }
  const approved = walkers.slice(0, 4)
  await db.query(
    `update public.profiles set status = 'deactivated', deactivated_at = coalesce(deactivated_at, now()), deactivation_reason = 'three_strikes'
     where id = $1`,
    [walkers[5]],
  )

  // Owners, households, dogs.
  const households: { id: string; owner: string; dogs: { id: string; size: string }[] }[] = []
  let dogN = 0
  for (let i = 1; i <= 12; i++) {
    const owner = await user(`owner-${pad(i)}`, 'owner', 'Test', `Owner ${pad(i)}`, 20 + i)
    const lat = CENTER.lat + ((i % 4) - 1.5) * 0.004
    const lng = CENTER.lng + (Math.floor(i / 4) - 1) * 0.005
    const hh = (
      await db.query(
        `update public.households set address1 = $2, city = 'Oakwood', state = 'OH', zip = '45419', lat = $3, lng = $4,
           in_service_area = $5, distance_miles_from_oakwood = $6, emergency_contact_name = 'Test Contact',
           emergency_contact_phone = '555-0199', meet_greet_status = $7, access_test_passed = $8
         where owner_id = $1 returning id`,
        [owner, `${100 + i * 10} ${STREETS[i % STREETS.length]}`, lat, lng, i !== 12, i === 12 ? 3.1 : 0.4, i <= 10 ? 'done' : 'requested', i <= 10],
      )
    ).rows[0].id as string
    const dogs: { id: string; size: string }[] = []
    const count = i <= 8 ? 2 : 1
    for (let d = 0; d < count && dogN < 20; d++, dogN++) {
      const id = seedId(`dog-${dogN}`)
      const weight = WEIGHTS[dogN % WEIGHTS.length]!
      await db.query(
        `insert into public.dogs (id, household_id, name, breed, sex, neutered, weight_lb, vaccines_current, leash_behavior, recall)
         values ($1, $2, $3, $4, $5, true, $6, true, $7, 'good') on conflict (id) do nothing`,
        [id, hh, `Test Dog ${pad(dogN + 1)}`, BREEDS[dogN % BREEDS.length], dogN % 2 ? 'female' : 'male', weight, dogN % 5 === 0 ? 'pulls' : 'loose'],
      )
      await db.query(
        `insert into public.dog_files (id, dog_id, kind, path) values ($1, $2, 'photo', $3) on conflict (id) do nothing`,
        [seedId(`dog-photo-${dogN}`), id, `${hh}/${id}/placeholder-${(dogN % 8) + 1}.jpg`],
      )
      const size = weight < 20 ? 'small' : weight < 50 ? 'medium' : weight < 90 ? 'large' : 'giant'
      dogs.push({ id, size })
    }
    if (i <= 10) {
      await db.query(
        `insert into public.intake_progress (household_id, step, completed_steps, completed_at, agreements_accepted_at, agreement_versions)
         values ($1, 6, '{1,2,3,4,5,6}', now(), now(), '{"ownerTerms":1}') on conflict (household_id) do nothing`,
        [hh],
      )
      const ring = opts.keyring
      await db.query(
        `insert into public.home_access (household_id, method, lockbox_code_enc, parking_notes, pet_location_in_home, leash_location, access_set_at)
         values ($1, $2, $3, 'Driveway is fine', 'Kitchen', 'Hook by the back door', now()) on conflict (household_id) do nothing`,
        [hh, ring ? 'lockbox' : 'owner_home', ring ? encrypt(`00${pad(i)}`, ring) : null],
      )
    }
    households.push({ id: hh, owner, dogs })
  }

  // 40 shifts, five in every state.
  const svc = services.find((s) => s.code === 'walk30')!.id
  let shiftCount = 0
  for (let n = 0; n < 40; n++) {
    const state = STATES[n % STATES.length]!
    const h = households[n % 10]!
    const walker = approved[n % approved.length]!
    const dogs = h.dogs.slice(0, n % 3 === 0 && h.dogs.length > 1 ? 2 : 1)
    const past = ['complete', 'cancelled', 'no_show'].includes(state)
    const live = ['arrived', 'walking', 'dropping_off'].includes(state)
    const start = new Date(now.getTime() + (past ? -(n + 1) * 86400_000 : live ? -10 * 60_000 : (n + 3) * 3600_000))
    const sizes = dogs.map((d) => d.size)
    const maxSize = ['giant', 'large', 'medium', 'small'].find((s) => sizes.includes(s))!
    const price = defaults.prices.walk30.oneOff + (dogs.length - 1) * defaults.prices.walk30.extraDogOneOff
    const held = state !== 'open' && !(state === 'cancelled' && n % 2 === 0)
    const id = seedId(`shift-${n}`)
    const r = await db.query(
      `insert into public.shifts (id, household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count,
         max_size_class, customer_price_cents, state, walker_id, claimed_at, claim_source, posted_pay_cents, posted_rate_cents_per_hr,
         locked_pay_cents, locked_rate_cents_per_hr, arrived_at, walk_started_at, halfway_done_at, returned_at, dropoff_at, completed_at,
         cancelled_at, cancelled_by, cancel_reason)
       values ($1, $2, $3, 'one_off', $4, 30, 35, $5, $6, $7, $8, $9, $10, $11, $12, 1167, 2000, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
       on conflict (id) do nothing returning id`,
      [
        id, h.id, svc, start, dogs.map((d) => d.id), dogs.length, maxSize, price, state,
        held ? walker : null, held ? new Date(start.getTime() - 86400_000) : null, held ? 'board' : null,
        held ? 1167 : null, held ? 2000 : null,
        ['arrived', 'walking', 'dropping_off', 'complete'].includes(state) ? start : null,
        ['walking', 'dropping_off', 'complete'].includes(state) ? start : null,
        ['dropping_off', 'complete'].includes(state) ? new Date(start.getTime() + 15 * 60_000) : null,
        ['dropping_off', 'complete'].includes(state) ? new Date(start.getTime() + 30 * 60_000) : null,
        state === 'complete' ? new Date(start.getTime() + 33 * 60_000) : null,
        state === 'complete' ? new Date(start.getTime() + 33 * 60_000) : null,
        ['cancelled', 'no_show'].includes(state) ? start : null,
        state === 'cancelled' ? 'owner' : state === 'no_show' ? 'system' : null,
        state === 'cancelled' ? 'seed: owner cancelled' : state === 'no_show' ? 'walker_no_show' : null,
      ],
    )
    shiftCount++
    if (r.rowCount && state === 'complete') {
      for (const d of dogs) {
        await db.query(
          `insert into public.dog_ratings (shift_id, dog_id, walker_id, stars, tags, note) values ($1, $2, $3, $4, '{calm}', 'Seed rating')
           on conflict (shift_id, dog_id) do nothing`,
          [id, d.id, walker, 3 + (n % 3)],
        )
      }
      await db.query(
        `insert into public.walker_ratings (shift_id, owner_id, walker_id, stars, tags) values ($1, $2, $3, $4, '{on_time}')
         on conflict (shift_id) do nothing`,
        [id, h.owner, walker, 4 + (n % 2)],
      )
    }
  }

  // Strikes: walker 03 at two, walker 04 at one.
  for (const [label, w] of [['strike-a', approved[2]], ['strike-b', approved[2]], ['strike-c', approved[3]]] as const) {
    await db.query(
      `insert into public.strikes (id, walker_id, kind) values ($1, $2, 'late_cancel') on conflict (id) do nothing`,
      [seedId(label), w],
    )
  }

  return { users: 1 + walkers.length + households.length, dogs: dogN, shifts: shiftCount }
}
