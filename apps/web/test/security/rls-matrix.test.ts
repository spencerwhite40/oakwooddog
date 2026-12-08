import type pg from 'pg'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { approvedWalker, createUser, ownerWithDog, pool, sql } from '../../../../packages/db/test/helpers'

/**
 * S-04 row-level security and role regression matrix.
 *
 * For every table and view in schema public, and for each of six callers (anon, an owner, another owner, a
 * walker, another walker, an admin), this checks which seeded rows the caller can select, insert (a copy of the
 * row), update and delete, against the expected matrix below. The matrix is data: each cell says which rows
 * the caller should reach, as `none`, `all`, or a SQL condition on the row (run by the test as the database
 * owner, with :uid and :hh standing for the caller's user id and household id).
 *
 * Writes run with triggers off (session_replication_role = replica), so the answer is exactly what grants and
 * policies allow: a protect trigger or an append-only trigger cannot hide a policy that is too wide. The
 * triggers have their own tests (rls.test.ts, adversarial.test.ts). Every write is rolled back.
 */

type Who = 'anon' | 'ownerA' | 'ownerB' | 'walker1' | 'walker2' | 'admin'
type Cell = 'none' | 'all' | string
/** One rule per kind of caller; both owners share the owner rule and both walkers the walker rule. */
type Rule = { anon?: Cell; owner: Cell; walker: Cell; admin: Cell }
type Entry = { select: Rule; insert?: Rule; update?: Rule; delete?: Rule; view?: boolean; key?: string[] }

const NONE: Rule = { anon: 'none', owner: 'none', walker: 'none', admin: 'none' }
const ADMIN_ONLY: Rule = { anon: 'none', owner: 'none', walker: 'none', admin: 'all' }
const PUBLIC_READ: Rule = { anon: 'all', owner: 'all', walker: 'all', admin: 'all' }
const SIGNED_IN_READ: Rule = { anon: 'none', owner: 'all', walker: 'all', admin: 'all' }
const ADMIN_WRITES = { insert: ADMIN_ONLY, update: ADMIN_ONLY, delete: ADMIN_ONLY }
const NO_WRITES = { insert: NONE, update: NONE, delete: NONE }

// Conditions on the row. :uid is the caller, :hh the caller's household.
const mine = (col: string) => `${col} = :uid`
const myHousehold = (col = 'household_id') => `${col} = :hh`
const myHouseholdShift = (col = 'shift_id') => `${col} in (select id from public.shifts where household_id = :hh)`
const myWalk = (col = 'shift_id') => `${col} in (select id from public.shifts where walker_id = :uid)`
const LIVE = `state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete') and (completed_at is null or completed_at > now() - interval '24 hours')`
const servesHousehold = (col = 'household_id') => `${col} in (select household_id from public.shifts where walker_id = :uid and ${LIVE})`
const canSeeDog = (col: string) => `${col} in (select unnest(dog_ids) from public.shifts where walker_id = :uid and ${LIVE})`
const own = (owner: Cell, walker: Cell, admin: Cell = 'all'): Rule => ({ anon: 'none', owner, walker, admin })
const self = (col: string) => own(mine(col), mine(col))
const walkerOwn = (col = 'walker_id') => own('none', mine(col))
const ownerOwn = (cond: string) => own(cond, 'none')

/** The expected matrix. Every table and view in public must be listed (checked below). */
const MATRIX: Record<string, Entry> = {
  access_reveals: { select: walkerOwn(), ...NO_WRITES },
  admin_alerts: { select: ADMIN_ONLY, ...NO_WRITES },
  admin_tasks: { select: ADMIN_ONLY, ...ADMIN_WRITES },
  audit_action_roles: { select: ADMIN_ONLY, ...NO_WRITES },
  audit_log: { select: ADMIN_ONLY, ...NO_WRITES },
  auto_book_rules: { select: walkerOwn(), insert: walkerOwn(), update: walkerOwn(), delete: walkerOwn() },
  availability: { select: walkerOwn(), insert: walkerOwn(), update: walkerOwn(), delete: walkerOwn() },
  // Feed tokens and imported calendars are read by their owner; the server writes them (0030).
  calendar_feeds: { select: own(mine('user_id'), mine('user_id'), mine('user_id')), ...NO_WRITES },
  blackout_dates: { select: PUBLIC_READ, ...ADMIN_WRITES },
  chat_messages: {
    select: own(
      `thread_id in (select id from public.chat_threads where owner_id = :uid) and (not blocked or sender_id = :uid)`,
      `thread_id in (select id from public.chat_threads where walker_id = :uid) and (not blocked or sender_id = :uid)`,
    ),
    ...NO_WRITES,
  },
  chat_reads: { select: self('user_id'), ...NO_WRITES },
  chat_threads: { select: own(mine('owner_id'), mine('walker_id')), ...NO_WRITES },
  config: { select: SIGNED_IN_READ, ...ADMIN_WRITES },
  credit_ledger: { select: ownerOwn(myHousehold()), ...NO_WRITES },
  data_export_requests: { select: self('user_id'), ...NO_WRITES },
  deductions: { select: walkerOwn(), ...NO_WRITES },
  deletion_requests: { select: self('user_id'), ...NO_WRITES },
  dog_files: {
    select: own(`dog_id in (select id from public.dogs where household_id = :hh)`, `kind = 'photo' and ${canSeeDog('dog_id')}`),
    // S-13: an owner may record only a path inside their own household and dog folder (0025).
    insert: ownerOwn(`dog_id in (select id from public.dogs where household_id = :hh) and path like :hh || '/' || dog_id || '/%'`),
    update: ownerOwn(`dog_id in (select id from public.dogs where household_id = :hh)`),
    delete: ownerOwn(`dog_id in (select id from public.dogs where household_id = :hh)`),
  },
  dog_rating_summary: { select: own('none', `dog_id in (select dog_id from public.dog_ratings where walker_id = :uid)`), view: true, key: ['dog_id'] },
  dog_ratings: { select: walkerOwn(), ...NO_WRITES },
  dogs: {
    select: own(myHousehold(), canSeeDog('id')),
    insert: ownerOwn(myHousehold()),
    update: ownerOwn(myHousehold()),
    delete: ownerOwn(myHousehold()),
  },
  external_busy: { select: walkerOwn(), ...NO_WRITES },
  external_calendars: { select: walkerOwn(), ...NO_WRITES },
  holidays: { select: PUBLIC_READ, ...ADMIN_WRITES },
  site_photos: { select: NONE, ...NO_WRITES },
  site_testimonials: { select: NONE, ...NO_WRITES },
  slot_waitlist: { select: ownerOwn(mine('owner_id')), ...NO_WRITES },
  cron_runs: { select: NONE, ...NO_WRITES },
  home_access: { select: ownerOwn(myHousehold()), ...NO_WRITES },
  household_walker_blocks: { select: own(myHousehold(), mine('walker_id')), ...NO_WRITES },
  households: { select: ownerOwn(mine('owner_id')), insert: NONE, update: ownerOwn(mine('owner_id')), delete: NONE },
  incident_actions: { select: ADMIN_ONLY, ...NO_WRITES },
  incidents: { select: self('reporter_id'), insert: NONE, update: ADMIN_ONLY, delete: NONE },
  intake_progress: { select: ownerOwn(myHousehold()), insert: ownerOwn(myHousehold()), update: ownerOwn(myHousehold()), delete: ownerOwn(myHousehold()) },
  invites: { select: ADMIN_ONLY, ...NO_WRITES },
  location_points: {
    // The owner sees the route only from arrival (WP-5.1); the walker sees their own walk's points.
    select: own(`${myHouseholdShift()} and recorded_at >= (select arrived_at from public.shifts s where s.id = shift_id)`, myWalk()),
    ...NO_WRITES,
  },
  meet_greet_requests: { select: ADMIN_ONLY, ...ADMIN_WRITES },
  notification_outbox: { select: ADMIN_ONLY, ...NO_WRITES },
  notification_settings: {
    select: own(mine('user_id'), mine('user_id'), mine('user_id')),
    insert: own(mine('user_id'), mine('user_id'), mine('user_id')),
    update: own(mine('user_id'), mine('user_id'), mine('user_id')),
    delete: own(mine('user_id'), mine('user_id'), mine('user_id')),
  },
  notifications: { select: self('user_id'), insert: NONE, update: own(mine('user_id'), mine('user_id'), mine('user_id')), delete: NONE },
  offers: { select: walkerOwn(), ...NO_WRITES },
  order_lines: { select: ownerOwn(`order_id in (select id from public.orders where household_id = :hh)`), ...NO_WRITES },
  orders: { select: ownerOwn(myHousehold()), ...NO_WRITES },
  pay_history: { select: ADMIN_ONLY, ...NO_WRITES },
  payout_lines: { select: walkerOwn(), ...NO_WRITES },
  payouts: { select: walkerOwn(), ...NO_WRITES },
  plan_visits: { select: ownerOwn(`plan_id in (select id from public.plans where household_id = :hh)`), ...NO_WRITES },
  plans: { select: ownerOwn(myHousehold()), ...NO_WRITES },
  price_tiers: { select: PUBLIC_READ, ...ADMIN_WRITES },
  profiles: { select: self('id'), insert: ADMIN_ONLY, update: self('id'), delete: NONE },
  promotions: { select: ADMIN_ONLY, ...ADMIN_WRITES },
  push_tokens: {
    select: own(mine('user_id'), mine('user_id'), mine('user_id')),
    insert: own(mine('user_id'), mine('user_id'), mine('user_id')),
    update: own(mine('user_id'), mine('user_id'), mine('user_id')),
    delete: own(mine('user_id'), mine('user_id'), mine('user_id')),
  },
  rate_limit_hits: { select: NONE, ...NO_WRITES },
  rating_skips: { select: ownerOwn(mine('owner_id')), insert: own(`${mine('owner_id')} and ${myHouseholdShift()}`, 'none', 'none'), update: NONE, delete: NONE },
  refunds: { select: ownerOwn(`order_id in (select id from public.orders where household_id = :hh)`), ...NO_WRITES },
  retention_runs: { select: ADMIN_ONLY, ...NO_WRITES },
  route_options: { select: own(myHousehold(), servesHousehold()), ...NO_WRITES },
  services: { select: PUBLIC_READ, ...ADMIN_WRITES },
  shift_events: { select: own(myHouseholdShift(), myWalk()), ...NO_WRITES },
  shift_favorites: {
    // Walkers star walks for themselves; nobody else, not even an admin, reads or writes another walker's stars.
    select: own('none', mine('walker_id'), 'none'),
    insert: own('none', mine('walker_id'), 'none'),
    update: own('none', mine('walker_id'), 'none'),
    delete: own('none', mine('walker_id'), 'none'),
  },
  shift_rows: { select: own(myHousehold(), mine('walker_id')), view: true, key: ['id'] },
  shifts: { select: own(myHousehold(), mine('walker_id')), ...NO_WRITES },
  strikes: { select: walkerOwn(), ...NO_WRITES },
  support_messages: {
    select: own(
      `sender <> 'internal_note' and ticket_id in (select id from public.support_tickets where user_id = :uid)`,
      `sender <> 'internal_note' and ticket_id in (select id from public.support_tickets where user_id = :uid)`,
    ),
    ...NO_WRITES,
  },
  support_tickets: { select: self('user_id'), insert: NONE, update: ADMIN_ONLY, delete: NONE },
  surcharge_rules: { select: PUBLIC_READ, ...ADMIN_WRITES },
  training_attempts: { select: walkerOwn(), ...NO_WRITES },
  training_progress: { select: walkerOwn(), ...NO_WRITES },
  walk_summaries: { select: own(myHouseholdShift(), myWalk()), ...NO_WRITES },
  walk_updates: { select: own(myHouseholdShift(), myWalk()), ...NO_WRITES },
  walker_admin_notes: { select: ADMIN_ONLY, ...ADMIN_WRITES },
  walker_interest: { select: ADMIN_ONLY, ...ADMIN_WRITES },
  walker_profiles: { select: self('user_id'), insert: NONE, update: self('user_id'), delete: NONE },
  walker_ratings: { select: ownerOwn(mine('owner_id')), ...NO_WRITES },
  walker_request_keys: {
    // Accepted: the walker app's idempotency keys are the caller's own (see docs/security-review.md).
    select: own(mine('user_id'), mine('user_id'), mine('user_id')),
    insert: own(mine('user_id'), mine('user_id'), mine('user_id')),
    update: own(mine('user_id'), mine('user_id'), mine('user_id')),
    delete: own(mine('user_id'), mine('user_id'), mine('user_id')),
  },
  walker_stats_daily: { select: walkerOwn(), ...NO_WRITES },
  weather_hold_choices: { select: ownerOwn(myHousehold()), ...NO_WRITES },
  weather_holds: { select: SIGNED_IN_READ, ...ADMIN_WRITES },
  webhook_events: { select: NONE, ...NO_WRITES },
}

// ---------- callers and seed rows ----------

const ids: Record<Who, { uid: string | null; hh: string | null }> = {} as never
let A: Awaited<ReturnType<typeof ownerWithDog>>
let B: Awaited<ReturnType<typeof ownerWithDog>>
let w1: string
let w2: string
let admin: string

async function seed() {
  A = await ownerWithDog('Alma')
  B = await ownerWithDog('Bert')
  w1 = await approvedWalker('Wyn')
  w2 = await approvedWalker('Wren')
  admin = await createUser('admin', 'Ada')
  Object.assign(ids, {
    anon: { uid: null, hh: null },
    ownerA: { uid: A.owner, hh: A.hh },
    ownerB: { uid: B.owner, hh: B.hh },
    walker1: { uid: w1, hh: null },
    walker2: { uid: w2, hh: null },
    admin: { uid: admin, hh: null },
  })
  const svc = (await sql(`select id from public.services where code = 'walk30'`)).rows[0].id as string
  const shift = async (hh: string, dog: string, walker: string | null, state: string, extra = '') =>
    (
      await sql(
        `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class,
           customer_price_cents, posted_pay_cents, posted_rate_cents_per_hr, state, walker_id, claimed_at, arrived_at, completed_at)
         values ($1, $2, 'one_off', now() + interval '2 days', 30, 35, array[$3::uuid], 1, 'medium', 2800, 1167, 2000, $4::public.shift_state, $5,
           case when $5::uuid is null then null else now() - interval '2 hours' end,
           case when $4 in ('arrived', 'complete') then now() - interval '90 minutes' end,
           case when $4 = 'complete' then now() - interval '1 hour' end) returning id`,
        [hh, svc, dog, state, walker],
      )
    ).rows[0].id as string
  const sA = await shift(A.hh, A.dog, w1, 'complete')
  const sB = await shift(B.hh, B.dog, w2, 'arrived')
  const oA = await shift(A.hh, A.dog, null, 'open')
  const oB = await shift(B.hh, B.dog, null, 'open')
  const sides = [
    { o: A.owner, hh: A.hh, dog: A.dog, w: w1, s: sA, open: oA, ow: w2 },
    { o: B.owner, hh: B.hh, dog: B.dog, w: w2, s: sB, open: oB, ow: w1 },
  ]
  await sql(`insert into public.holidays (date, name) values ('2030-12-25', 'Test day') on conflict do nothing`)
  await sql(`insert into public.blackout_dates (date, reason) values ('2030-12-24', 'Closed') on conflict do nothing`)
  await sql(`insert into public.surcharge_rules (code, amount_cents) values ('holiday', 100) on conflict do nothing`)
  await sql(`insert into public.price_tiers (service_id, tier, base_cents, extra_dog_cents) values ($1, 'one_off', 2800, 1000)`, [svc])
  await sql(`insert into public.promotions (code, name, kind, value) values ('TEST10', 'Test', 'percent', 10)`)
  await sql(`insert into public.audit_log (action, entity, entity_id) values ('test', 'test', '1')`)
  await sql(`insert into public.meet_greet_requests (name, email, phone, address, dogs_text) values ('M', 'm@example.test', '555', '1 Way', 'Rex')`)
  await sql(`insert into public.walker_interest (name, email, phone) values ('W', 'w@example.test', '555')`)
  await sql(`insert into public.webhook_events (id, provider, type) values ($1, 'stripe', 'test')`, [`evt_${randomUUID()}`])
  await sql(`insert into public.admin_tasks (kind) values ('test')`)
  await sql(`insert into public.rate_limit_hits (bucket, key_hash) values ('test', 'x')`)
  await sql(`insert into public.invites (email, role, token_hash, expires_at) values ('i@example.test', 'walker', $1, now() + interval '1 day')`, [randomUUID()])
  await sql(`insert into public.admin_alerts (rule, dedupe_key, title, body) values ('test', $1, 'T', 'B')`, [randomUUID()])
  await sql(`insert into public.retention_runs (ran_at, counts) values (now(), '{}')`)
  await sql(`insert into public.cron_runs (job, last_started_at, last_ok) values ('test', now(), true)`)
  const hold = (await sql(`insert into public.weather_holds (starts_at, ends_at, reason) values (now() + interval '30 days', now() + interval '31 days', 'Ice') returning id`)).rows[0].id
  for (const x of sides) {
    const q = (text: string, params: unknown[] = []) => sql(text, params)
    await q(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2), ($1, 'vaccine_record', $3)`, [x.dog, `${x.hh}/${x.dog}/${randomUUID()}.jpg`, `${x.hh}/${x.dog}/${randomUUID()}.pdf`])
    await q(`insert into public.intake_progress (household_id) values ($1) on conflict do nothing`, [x.hh])
    await q(`insert into public.home_access (household_id, method, door_code_enc, parking_notes) values ($1, 'door_code', 'v1:k:n:c:t', 'Drive')`, [x.hh])
    await q(`insert into public.access_reveals (shift_id, walker_id, fields) values ($1, $2, '{doorCode}')`, [x.s, x.w])
    const plan = (await q(`insert into public.plans (household_id, min_end_at) values ($1, now() + interval '30 days') returning id`, [x.hh])).rows[0].id
    await q(`insert into public.plan_visits (plan_id, service_id, weekday, start_local_time, dog_ids) values ($1, $2, 1, '09:00', array[$3::uuid])`, [plan, svc, x.dog])
    const order = (await q(`insert into public.orders (household_id, kind, amount_cents) values ($1, 'one_off', 2800) returning id`, [x.hh])).rows[0].id
    await q(`insert into public.order_lines (order_id, description, amount_cents) values ($1, 'Walk', 2800)`, [order])
    await q(`insert into public.refunds (order_id, amount_cents, reason) values ($1, 100, 'test')`, [order])
    await q(`insert into public.shift_events (shift_id, event) values ($1, 'test')`, [x.s])
    await q(`insert into public.offers (shift_id, walker_id) values ($1, $2)`, [x.open, x.w])
    await q(`insert into public.route_options (household_id, option_index, polyline, distance_m, duration_s) values ($1, 0, 'p', 1000, 900)`, [x.hh])
    // One point before arrival and one after: the owner may see only the second.
    await q(
      `insert into public.location_points (shift_id, lat, lng, recorded_at) values ($1, 39.7, -84.1, now() - interval '100 minutes'), ($1, 39.7, -84.1, now() - interval '80 minutes')`,
      [x.s],
    )
    await q(`insert into public.walk_summaries (shift_id) values ($1)`, [x.s])
    await q(`insert into public.walk_updates (shift_id, kind, photo_path, note) values ($1, 'halfway', $2, 'Good')`, [x.s, `${x.s}/${'a'.repeat(32)}.jpg`])
    await q(`insert into public.availability (walker_id, weekday, start_local_time, end_local_time) values ($1, 1, '08:00', '12:00')`, [x.w])
    await q(`insert into public.auto_book_rules (walker_id) values ($1)`, [x.w])
    const extCal = (await q(`insert into public.external_calendars (walker_id, url) values ($1, 'https://calendar.example.com/a.ics') returning id`, [x.w])).rows[0].id
    await q(`insert into public.external_busy (calendar_id, walker_id, starts_at, ends_at) values ($1, $2, now(), now() + interval '1 hour')`, [extCal, x.w])
    const sitePhoto = (await q(`insert into public.site_photos (placement, mime, width, height, bytes) values ('gallery', 'image/jpeg', 800, 600, decode('ffd8ffe0', 'hex')) returning id`)).rows[0].id
    await q(`insert into public.site_testimonials (quote, name, photo_id, permission_confirmed) values ('A lovely walker for our dog.', 'Dana R.', $1, true)`, [sitePhoto])
    await q(`insert into public.dog_ratings (shift_id, dog_id, walker_id, stars, note) values ($1, $2, $3, 4, 'Calm')`, [x.s, x.dog, x.w])
    await q(`insert into public.walker_ratings (shift_id, owner_id, walker_id, stars) values ($1, $2, $3, 5)`, [x.s, x.o, x.w])
    await q(`insert into public.strikes (walker_id, kind) values ($1, 'late_cancel')`, [x.w])
    await q(`insert into public.deductions (walker_id, amount_cents, reason) values ($1, 100, 'test')`, [x.w])
    await q(`insert into public.payouts (walker_id, period_start, period_end) values ($1, '2030-01-07', '2030-01-13')`, [x.w])
    await q(`insert into public.payout_lines (walker_id, shift_id, pay_cents, kind, earned_on) values ($1, $2, 1167, 'shift', current_date)`, [x.w, x.s])
    await q(`insert into public.walker_stats_daily (walker_id, date) values ($1, current_date)`, [x.w])
    const thread = (await q(`insert into public.chat_threads (shift_id, owner_id, walker_id) values ($1, $2, $3) returning id`, [x.s, x.o, x.w])).rows[0].id
    await q(`insert into public.chat_messages (thread_id, sender_id, body) values ($1, $2, 'Hi'), ($1, $3, 'Hello')`, [thread, x.o, x.w])
    await q(`insert into public.chat_messages (thread_id, sender_id, body, blocked) values ($1, $2, 'blocked text', true)`, [thread, x.w])
    await q(`insert into public.chat_reads (thread_id, user_id) values ($1, $2), ($1, $3)`, [thread, x.o, x.w])
    for (const u of [x.o, x.w]) {
      await q(`insert into public.calendar_feeds (user_id, token) values ($1, $2)`, [u, randomUUID()])
      await q(`insert into public.notifications (user_id, kind, title, body) values ($1, 'test', 'T', 'B')`, [u])
      await q(`insert into public.push_tokens (user_id, token, platform) values ($1, $2, 'ios')`, [u, `tok-${randomUUID()}`])
      await q(`insert into public.notification_settings (user_id) values ($1) on conflict do nothing`, [u])
      await q(`insert into public.notification_outbox (user_id, kind) values ($1, 'test')`, [u])
      await q(`insert into public.data_export_requests (user_id) values ($1)`, [u])
      await q(`insert into public.deletion_requests (user_id) values ($1)`, [u])
      await q(`insert into public.walker_request_keys (user_id, key, route) values ($1, $2, 'test')`, [u, `key-${randomUUID()}`])
      const t = (await q(`insert into public.support_tickets (user_id, email, topic, subject) values ($1, 'u@example.test', 'other', 'Help') returning id`, [u])).rows[0].id
      await q(`insert into public.support_messages (ticket_id, sender, body) values ($1, 'user', 'Q'), ($1, 'internal_note', 'note')`, [t])
    }
    await q(`select public.grant_credit($1, 500, 'goodwill')`, [x.hh])
    const inc = (await q(`insert into public.incidents (reporter_id, shift_id, type, severity, note) values ($1, $2, 'other', 'info', 'n') returning id`, [x.w, x.s])).rows[0].id
    await q(`insert into public.incident_actions (incident_id, kind) values ($1, 'note')`, [inc])
    await q(`insert into public.weather_hold_choices (shift_id, household_id, choice) values ($1, $2, 'credit')`, [x.open, x.hh])
    await q(`insert into public.pay_history (shift_id, rate_cents_per_hr, pay_cents) values ($1, 2000, 1167)`, [x.open])
    await q(`insert into public.shift_favorites (walker_id, shift_id) values ($1, $2)`, [x.w, x.open])
    await q(`insert into public.household_walker_blocks (household_id, walker_id, blocked_by) values ($1, $2, 'owner')`, [x.hh, x.ow])
    await q(`insert into public.slot_waitlist (household_id, owner_id, service, dog_ids, starts_at) values ($1, $2, 'walk30', array[$3::uuid], now() + interval '3 days')`, [x.hh, x.o, x.dog])
    await q(`insert into public.training_progress (walker_id, version) values ($1, 1) on conflict do nothing`, [x.w])
    await q(`insert into public.training_attempts (walker_id, version, score_pct, passed) values ($1, 1, 90, true)`, [x.w])
    await q(`insert into public.walker_admin_notes (walker_id) values ($1)`, [x.w])
    await q(`insert into public.rating_skips (shift_id, owner_id) values ($1, $2)`, [x.open, x.o])
  }
  void hold
}

// ---------- running a caller ----------

type Q = pg.PoolClient

/** One transaction as the caller, rolled back at the end. With writes, triggers are off (see top). */
async function asCaller<T>(who: Who, writes: boolean, fn: (c: Q) => Promise<T>): Promise<T> {
  const { uid } = ids[who]
  const role = uid ? 'authenticated' : 'anon'
  const c = await pool.connect()
  try {
    await c.query('begin')
    if (writes) await c.query(`set local session_replication_role = replica`)
    await c.query(`set local role ${role}`)
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(uid ? { sub: uid, role } : { role })])
    return await fn(c)
  } finally {
    await c.query('rollback').catch(() => {})
    c.release()
  }
}

const denied = (e: unknown) => {
  const err = e as { code?: string; message?: string }
  return err.code === '42501' || /row-level security|permission denied/.test(err.message ?? '')
}

type Meta = { name: string; key: string[]; cols: string[]; insertCols: string[]; updateCol: string; view: boolean }
const metas = new Map<string, Meta>()

async function loadMeta(name: string, e: Entry): Promise<Meta> {
  const cols = (
    await sql(
      `select a.attname from pg_attribute a where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`,
      [name],
    )
  ).rows.map((r) => r.attname as string)
  if (e.view) return { name, key: e.key!, cols, insertCols: [], updateCol: cols[0]!, view: true }
  const key = (
    await sql(
      `select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
        where i.indrelid = ('public.' || $1)::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`,
      [name],
    )
  ).rows.map((r) => r.attname as string)
  // A copy keeps every column except generated ones and a key the database fills in itself.
  const skip = (
    await sql(
      `select a.attname from pg_attribute a
         left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and not a.attisdropped
          and (a.attgenerated <> '' or a.attidentity <> '' or (d.adbin is not null and a.attname = any ($2::text[])))`,
      [name, key],
    )
  ).rows.map((r) => r.attname as string)
  const fixed = (
    await sql(
      `select a.attname from pg_attribute a where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and (a.attgenerated <> '' or a.attidentity <> '')`,
      [name],
    )
  ).rows.map((r) => r.attname as string)
  // The no-op update sets a column to itself; identity and generated columns cannot be written at all.
  const updateCol = cols.find((c) => !fixed.includes(c))!
  return { name, key, cols, insertCols: cols.filter((c) => !skip.includes(c)), updateCol, view: false }
}

const keyExpr = (m: Meta) => (m.key.length === 1 ? `${m.key[0]}::text` : `concat_ws('|', ${m.key.map((k) => `${k}::text`).join(', ')})`)
const keyWhere = (m: Meta) => `${keyExpr(m)} = $1`

function ruleFor(r: Rule | undefined, who: Who): Cell {
  if (!r) return 'none'
  if (who === 'anon') return r.anon ?? 'none'
  if (who === 'admin') return r.admin
  return who.startsWith('owner') ? r.owner : r.walker
}

/** The keys of the rows this caller should reach, by the matrix cell, computed as the database owner. */
async function expected(m: Meta, cell: Cell, who: Who): Promise<string[]> {
  if (cell === 'none') return []
  const { uid, hh } = ids[who]
  const lit = (v: string | null) => (v ? `'${v}'::uuid` : 'null::uuid')
  const cond = cell === 'all' ? 'true' : cell.replaceAll(':uid', lit(uid)).replaceAll(':hh', lit(hh))
  return (await sql(`select ${keyExpr(m)} k from public.${m.name} where ${cond}`)).rows.map((r) => r.k as string).sort()
}

const allKeys = async (m: Meta) => (await sql(`select ${keyExpr(m)} k from public.${m.name}`)).rows.map((r) => r.k as string)

async function seenBy(m: Meta, who: Who): Promise<string[]> {
  return asCaller(who, false, async (c) => {
    try {
      return (await c.query(`select ${keyExpr(m)} k from public.${m.name}`)).rows.map((r) => r.k as string).sort()
    } catch (e) {
      if (denied(e)) return []
      throw e
    }
  })
}

/** Rows whose write passed the grants and policies for this caller, trying each row in its own savepoint. */
async function writableBy(m: Meta, op: 'insert' | 'update' | 'delete', who: Who): Promise<string[]> {
  const keys = await allKeys(m)
  const rows = op === 'insert' ? (await sql(`select ${keyExpr(m)} k, to_jsonb(t) j from public.${m.name} t`)).rows : []
  return asCaller(who, true, async (c) => {
    const out: string[] = []
    for (const k of keys) {
      await c.query('savepoint w')
      try {
        let n = 0
        if (op === 'update') n = (await c.query(`update public.${m.name} set ${m.updateCol} = ${m.updateCol} where ${keyWhere(m)}`, [k])).rowCount ?? 0
        if (op === 'delete') n = (await c.query(`delete from public.${m.name} where ${keyWhere(m)}`, [k])).rowCount ?? 0
        if (op === 'insert') {
          const j = rows.find((r) => r.k === k)!.j
          const list = m.insertCols.join(', ')
          n = (await c.query(`insert into public.${m.name} (${list}) select ${list} from jsonb_populate_record(null::public.${m.name}, $1)`, [j])).rowCount ?? 0
        }
        if (n > 0) out.push(k)
      } catch (e) {
        // Refused by a grant or a policy: not writable. Anything else (a unique key, a check) came after the policy check passed.
        if (!denied(e)) out.push(k)
      }
      await c.query('rollback to savepoint w')
    }
    return out.sort()
  })
}

const CALLERS: Who[] = ['anon', 'ownerA', 'ownerB', 'walker1', 'walker2', 'admin']

beforeAll(async () => {
  await seed()
  for (const [name, e] of Object.entries(MATRIX)) metas.set(name, await loadMeta(name, e))
})
afterAll(() => pool.end())

describe('the matrix covers the schema', () => {
  it('lists every table and view in public, and no table has row-level security turned off', async () => {
    const rels = (await sql(`select c.relname, c.relkind, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'f')`)).rows
    expect(rels.map((r) => r.relname).sort()).toEqual(Object.keys(MATRIX).sort())
    expect(rels.filter((r) => r.relkind !== 'v' && !r.relrowsecurity).map((r) => r.relname)).toEqual([])
  })
  it('runs every view as the caller, so the tables underneath keep their policies', async () => {
    const views = (await sql(`select c.relname, c.reloptions from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v'`)).rows
    for (const v of views) expect(v.reloptions ?? [], v.relname).toContain('security_invoker=true')
  })
  it('has seed rows in every table, so no line of the matrix passes for want of data', async () => {
    const empty: string[] = []
    for (const m of metas.values()) if ((await allKeys(m)).length === 0) empty.push(m.name)
    expect(empty).toEqual([])
  })
})

for (const [name, e] of Object.entries(MATRIX)) {
  describe(name, () => {
    for (const op of ['select', 'insert', 'update', 'delete'] as const) {
      if (op !== 'select' && e.view) continue
      it(`${op} reaches only the rows the matrix allows, for each caller`, async () => {
        const m = metas.get(name)!
        const got: Record<string, string[]> = {}
        const want: Record<string, string[]> = {}
        for (const who of CALLERS) {
          want[who] = await expected(m, ruleFor(e[op], who), who)
          got[who] = op === 'select' ? await seenBy(m, who) : await writableBy(m, op, who)
        }
        expect(got).toEqual(want)
      })
    }
  })
}
