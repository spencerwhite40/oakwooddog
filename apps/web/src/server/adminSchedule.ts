import 'server-only'
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import {
  addLocalDays,
  countOnLocalDay,
  DAY_MS,
  eligibleWalkers,
  intervalsConflict,
  localDate,
  maxMatching,
  milesBetween,
  payFor,
  visitInterval,
  walkerIneligibility,
  weekStartMonday,
  zonedToUtc,
  type Ineligible,
  type Visit,
  type WalkerCandidate,
} from '@opc/core'
import { serviceCenter } from '@/lib/config'
import { withUser, type Tx } from '@/lib/db'
import { loadCandidates } from '@/lib/walkerJobs'

/**
 * D-02 schedule reads, and the P-23 eligibility check. Offers use the same eligibility as auto-book (G1, E5):
 * walkerIneligibility from packages/core with each walker's own limits from their auto-book rule when they
 * have one (distance, dogs, size, notice, availability, the services they take and a daily cap), loaded by
 * the same loadCandidates the auto-book job uses. The SQL function re-checks what it can inside the send.
 */

export type ScheduleView = 'day' | 'week'
export type ScheduleFilter = { view: ScheduleView; date: string; walker?: string; household?: string; status?: string }

export const SCHEDULE_STATUSES = ['open', 'claimed', 'arrived', 'walking', 'dropping_off', 'complete', 'cancelled', 'no_show'] as const

export type ScheduleShift = {
  id: string
  start: string
  durationMin: number
  walkerMinutes: number
  service: string
  serviceCode: ServiceCode
  dogs: string
  householdId: string
  owner: string | null
  walkerId: string | null
  walker: string | null
  state: string
  priceCents: number
  payCents: number
  rateCentsPerHr: number
  takePerHrCents: number
  overridden: boolean
  hoursUntil: number
  needsAttention: boolean
  openOffers: number
  weatherHold: boolean
}

export function scheduleRange(f: Pick<ScheduleFilter, 'view' | 'date'>, tz: string): { from: Date; to: Date; days: string[] } {
  const first = f.view === 'week' ? weekStartMonday(f.date) : f.date
  const n = f.view === 'week' ? 7 : 1
  const days = Array.from({ length: n }, (_, i) => addLocalDays(first, i))
  return { from: zonedToUtc(first, '00:00', tz), to: zonedToUtc(addLocalDays(first, n), '00:00', tz), days }
}

/** What the walk pays now: an override first, then the locked pay once claimed, then the posted pay. */
export function effectivePay(r: { state: string; pay_override_cents: number | null; locked_pay_cents: number | null; posted_pay_cents: number | null }) {
  if (r.pay_override_cents != null) return r.pay_override_cents
  if (r.state !== 'open' && r.locked_pay_cents != null) return r.locked_pay_cents
  return r.posted_pay_cents ?? 0
}

export const takePerHour = (priceCents: number, payCents: number, walkerMinutes: number) => Math.round(((priceCents - payCents) * 60) / walkerMinutes)

export async function loadSchedule(adminId: string, f: ScheduleFilter, cfg: Config, now = new Date()) {
  const { from, to, days } = scheduleRange(f, cfg.timezone)
  const alertHours = cfg.unclaimed.alertHours
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(
        `select s.id, s.scheduled_start, s.duration_min, s.walker_minutes, sv.name as service, sv.code, s.household_id, s.walker_id, s.state::text,
           public.shift_price_cents(s.id) as customer_price_cents, s.posted_pay_cents, s.posted_rate_cents_per_hr, s.locked_pay_cents, s.locked_rate_cents_per_hr, s.pay_override_cents,
           s.weather_hold_id,
           coalesce((select string_agg(d.name, ', ' order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '') as dogs,
           nullif(trim(concat_ws(' ', o.first_name, o.last_name)), '') as owner, nullif(trim(concat_ws(' ', w.first_name, w.last_name)), '') as walker,
           (select count(*)::int from public.offers x where x.shift_id = s.id and x.status = 'sent' and (x.expires_at is null or x.expires_at > $5)) as open_offers
         from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
         join public.profiles o on o.id = h.owner_id left join public.profiles w on w.id = s.walker_id
         where s.scheduled_start >= $1 and s.scheduled_start < $2
           and ($3::uuid is null or s.walker_id = $3::uuid) and ($4::uuid is null or s.household_id = $4::uuid)
           and ($6::text is null or s.state::text = $6::text)
         order by s.scheduled_start, s.id limit 1000`,
        [from, to, f.walker ?? null, f.household ?? null, now, f.status ?? null],
      )
    ).rows
    const shifts: ScheduleShift[] = rows.map((r) => {
      const pay = effectivePay(r)
      const hours = (new Date(r.scheduled_start).getTime() - now.getTime()) / 3_600_000
      return {
        id: r.id,
        start: new Date(r.scheduled_start).toISOString(),
        durationMin: r.duration_min,
        walkerMinutes: r.walker_minutes,
        service: r.service,
        serviceCode: r.code,
        dogs: r.dogs,
        householdId: r.household_id,
        owner: r.owner,
        walkerId: r.walker_id,
        walker: r.walker,
        state: r.state,
        priceCents: r.customer_price_cents,
        payCents: pay,
        rateCentsPerHr: (r.state === 'open' ? r.posted_rate_cents_per_hr : (r.locked_rate_cents_per_hr ?? r.posted_rate_cents_per_hr)) ?? 0,
        takePerHrCents: takePerHour(r.customer_price_cents, pay, r.walker_minutes),
        overridden: r.pay_override_cents != null,
        hoursUntil: hours,
        needsAttention: r.state === 'open' && hours >= 0 && hours < alertHours,
        openOffers: r.open_offers,
        weatherHold: Boolean(r.weather_hold_id),
      }
    })
    const walkers = (
      await c.query(
        `select p.id, coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email) as name from public.profiles p
         where p.role = 'walker' and p.deleted_at is null order by name limit 500`,
      )
    ).rows.map((r) => ({ id: r.id as string, name: r.name as string }))
    const households = (
      await c.query(
        `select h.id, coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email) as name from public.households h
         join public.profiles p on p.id = h.owner_id where p.role = 'owner' and exists (select 1 from public.shifts s where s.household_id = h.id) order by name limit 1000`,
      )
    ).rows.map((r) => ({ id: r.id as string, name: r.name as string }))
    return { shifts, walkers, households, days, from: from.toISOString(), to: to.toISOString() }
  })
}

// ---------- free walkers per hour (D-02 bookable-times count) ----------

export type HourCount = { hour: string; start: string; free: number }

/**
 * For each hour of one day: how many more 30-minute, one-medium-dog walks at the center of Oakwood could still
 * be booked, after every overlapping open shift has its own eligible walker. 0 marks a gap the booking screen
 * would not offer. A probe, not a promise: real households sit at other distances.
 */
export async function freeWalkersByHour(adminId: string, date: string, cfg: Config, now = new Date()): Promise<HourCount[]> {
  const tz = cfg.timezone
  const dayStart = zonedToUtc(date, '00:00', tz)
  return withUser(adminId, async (c) => {
    const { walkers } = await loadCandidates(c, now, cfg)
    const open = await openVisitsBetween(c, new Date(dayStart.getTime() - DAY_MS / 4), new Date(dayStart.getTime() + DAY_MS + DAY_MS / 4))
    const out: HourCount[] = []
    for (let h = 7; h <= 20; h++) {
      const hh = String(h).padStart(2, '0')
      const start = zonedToUtc(date, `${hh}:00`, tz)
      const probe: Visit = {
        householdId: '00000000-0000-0000-0000-000000000000',
        service: 'walk30',
        start,
        durationMin: cfg.prices.walk30.minutes,
        dogCount: 1,
        maxSizeClass: 'medium',
        home: serviceCenter(cfg),
        inServiceArea: true,
      }
      out.push({ hour: `${hh}:00`, start: start.toISOString(), free: start.getTime() <= now.getTime() ? 0 : freeCount(probe, open, walkers, now, cfg) })
    }
    return out
  })
}

/** How many copies of `probe` fit after the overlapping open shifts are matched. */
export function freeCount(probe: Visit, openShifts: readonly Visit[], walkers: readonly WalkerCandidate[], now: Date, cfg: Config): number {
  const buffer = cfg.pay.conflictBufferMinutes
  const iv = visitInterval(probe)
  const eligibleFor = (v: Visit) => eligibleWalkers(v, walkers, now, cfg).map((w) => w.id)
  const mine = eligibleFor(probe)
  if (!mine.length) return 0
  const others = openShifts.filter((s) => intervalsConflict(visitInterval(s), iv, buffer)).map(eligibleFor)
  const before = maxMatching(others).size
  let k = 0
  while (k < mine.length && maxMatching([...others, ...Array.from({ length: k + 1 }, () => mine)]).size === before + k + 1) k++
  return k
}

async function openVisitsBetween(c: Tx, from: Date, to: Date): Promise<Visit[]> {
  return (
    await c.query(
      `select s.id, s.household_id, sv.code, s.scheduled_start, s.duration_min, s.dog_count, s.max_size_class, h.lat, h.lng, h.in_service_area
         from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
        where s.state = 'open' and s.scheduled_start between $1 and $2 and h.lat is not null and h.lng is not null`,
      [from, to],
    )
  ).rows.map((s) => ({
    id: s.id,
    householdId: s.household_id,
    service: s.code,
    start: new Date(s.scheduled_start),
    durationMin: s.duration_min,
    dogCount: s.dog_count,
    maxSizeClass: s.max_size_class,
    home: { lat: s.lat, lng: s.lng },
    inServiceArea: s.in_service_area,
  }))
}

// ---------- shift detail (drawer) and P-23 eligibility ----------

export type OfferCandidate = {
  walkerId: string
  name: string
  distanceMiles: number
  completedWalks: number
  avgStars: number | null
  activeStrikes: number
  claimedThatDay: number
}

export const INELIGIBLE_WORDS: Record<Ineligible | 'service' | 'max_per_day' | 'not_open' | 'not_found', string> = {
  inactive: 'This walker is not active.',
  not_approved: 'This walker is not approved yet.',
  agreement: 'This walker has not signed the current agreement.',
  training: 'This walker has not finished the current training.',
  paused: 'This walker has paused new walks.',
  availability: 'This walk is outside the walker’s availability.',
  overlap: 'This walker has another walk at that time.',
  out_of_area: 'The household is outside the service area.',
  too_far: 'The household is farther than this walker travels.',
  dogs: 'This walk has more dogs than this walker takes.',
  size: 'A dog on this walk is larger than this walker takes.',
  blocked: 'This walker and household are blocked from each other.',
  too_soon: 'This walk starts sooner than this walker’s notice setting.',
  service: 'This walker does not take this kind of walk.',
  max_per_day: 'This walker already has their most walks for that day.',
  not_open: 'Only open walks can be offered.',
  not_found: 'Walk not found.',
}

type ShiftVisit = { visit: Visit; state: string; walkerId: string | null }

export async function visitForShift(c: Tx, shiftId: string): Promise<ShiftVisit | null> {
  const s = (
    await c.query(
      `select s.id, s.household_id, sv.code, s.scheduled_start, s.duration_min, s.dog_count, s.max_size_class, s.state::text, s.walker_id,
         h.lat, h.lng, h.in_service_area
       from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id where s.id = $1`,
      [shiftId],
    )
  ).rows[0]
  if (!s || s.lat == null || s.lng == null) return null
  return {
    state: s.state,
    walkerId: s.walker_id,
    visit: {
      id: s.id,
      householdId: s.household_id,
      service: s.code as ServiceCode,
      start: new Date(s.scheduled_start),
      durationMin: s.duration_min,
      dogCount: s.dog_count,
      maxSizeClass: s.max_size_class as SizeClass,
      home: { lat: s.lat, lng: s.lng },
      inServiceArea: s.in_service_area,
    },
  }
}

/** Why this walker cannot be offered this walk, or null. The auto-book rules, without the walker's opt-in or minimum rate. */
export function offerIneligibility(v: Visit, w: WalkerCandidate, shifts: readonly { start: Date; end: Date }[], now: Date, cfg: Config): keyof typeof INELIGIBLE_WORDS | null {
  if (w.rule && !w.rule.serviceCodes.includes(v.service)) return 'service'
  if (w.rule && countOnLocalDay(shifts, v.start, cfg.timezone) >= w.rule.maxShiftsPerDay) return 'max_per_day'
  return walkerIneligibility(v, w, now, cfg, { requireAvailability: w.rule?.onlyWithinAvailability ?? true })
}

export async function offerCandidates(c: Tx, shiftId: string, cfg: Config, now: Date): Promise<{ eligible: OfferCandidate[]; ineligible: number } | null> {
  const sv = await visitForShift(c, shiftId)
  if (!sv || sv.state !== 'open') return null
  const { walkers, shiftsByWalker } = await loadCandidates(c, now, cfg)
  const ok = walkers.filter((w) => offerIneligibility(sv.visit, w, shiftsByWalker[w.id] ?? [], now, cfg) == null)
  if (!ok.length) return { eligible: [], ineligible: walkers.length }
  const cards = (
    await c.query(
      `select p.id, coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email) as name,
         (select count(*)::int from public.shifts s where s.walker_id = p.id and s.state = 'complete') as done,
         (select avg(r.stars)::float from public.walker_ratings r where r.walker_id = p.id) as stars,
         (select count(*)::int from public.strikes k where k.walker_id = p.id and k.voided_at is null and k.expires_at > $2) as strikes
       from public.profiles p where p.id = any ($1::uuid[])`,
      [ok.map((w) => w.id), now],
    )
  ).rows
  const eligible = ok
    .map((w) => {
      const card = cards.find((x) => x.id === w.id)
      return {
        walkerId: w.id,
        name: card?.name ?? 'Walker',
        distanceMiles: Math.round(milesBetween(w.home!, sv.visit.home) * 10) / 10,
        completedWalks: card?.done ?? 0,
        avgStars: card?.stars == null ? null : Math.round(card.stars * 10) / 10,
        activeStrikes: card?.strikes ?? 0,
        claimedThatDay: countOnLocalDay(shiftsByWalker[w.id] ?? [], sv.visit.start, cfg.timezone),
      }
    })
    .sort((a, b) => a.distanceMiles - b.distanceMiles || a.name.localeCompare(b.name))
  return { eligible, ineligible: walkers.length - ok.length }
}

export type ShiftDrawer = {
  shift: ScheduleShift & { bandMin: number; bandMax: number; pastBand: boolean; address: string | null; ownerNote: string | null; overrideReason: string | null }
  events: { id: number; event: string; actor: string | null; at: string; detail: string }[]
  offers: { id: string; walker: string; status: string; expiresAt: string | null; reason: string | null; at: string }[]
  candidates: { eligible: OfferCandidate[]; ineligible: number } | null
}

export async function loadShiftDrawer(adminId: string, shiftId: string, cfg: Config, now = new Date()): Promise<ShiftDrawer | null> {
  return withUser(adminId, async (c) => {
    const r = (
      await c.query(
        `select s.*, s.state::text as st, sv.name as service, sv.code, concat_ws(', ', h.address1, h.city) as address,
           coalesce((select string_agg(d.name, ', ' order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '') as dogs,
           nullif(trim(concat_ws(' ', o.first_name, o.last_name)), '') as owner, nullif(trim(concat_ws(' ', w.first_name, w.last_name)), '') as walker
         from public.shift_rows s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
         join public.profiles o on o.id = h.owner_id left join public.profiles w on w.id = s.walker_id where s.id = $1`,
        [shiftId],
      )
    ).rows[0]
    if (!r) return null
    const pay = effectivePay({ ...r, state: r.st })
    const hours = (new Date(r.scheduled_start).getTime() - now.getTime()) / 3_600_000
    const rate = (r.st === 'open' ? r.posted_rate_cents_per_hr : (r.locked_rate_cents_per_hr ?? r.posted_rate_cents_per_hr)) ?? 0
    const events = (
      await c.query(
        `select e.id, e.event, e.from_state::text, e.to_state::text, e.payload, e.created_at, e.actor_role,
           nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as actor
         from public.shift_events e left join public.profiles p on p.id = e.actor_id where e.shift_id = $1 order by e.id desc limit 50`,
        [shiftId],
      )
    ).rows
    const offers = (
      await c.query(
        `select x.id, x.status::text, x.expires_at, x.reason, x.created_at, coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email) as walker
         from public.offers x join public.profiles p on p.id = x.walker_id where x.shift_id = $1 order by x.created_at desc`,
        [shiftId],
      )
    ).rows
    const candidates = r.st === 'open' && hours > 0 ? await offerCandidates(c, shiftId, cfg, now) : null
    return {
      shift: {
        id: r.id,
        start: new Date(r.scheduled_start).toISOString(),
        durationMin: r.duration_min,
        walkerMinutes: r.walker_minutes,
        service: r.service,
        serviceCode: r.code,
        dogs: r.dogs,
        householdId: r.household_id,
        owner: r.owner,
        walkerId: r.walker_id,
        walker: r.walker,
        state: r.st,
        priceCents: r.customer_price_cents,
        payCents: pay,
        rateCentsPerHr: rate,
        takePerHrCents: takePerHour(r.customer_price_cents, pay, r.walker_minutes),
        overridden: r.pay_override_cents != null,
        hoursUntil: hours,
        needsAttention: r.st === 'open' && hours >= 0 && hours < cfg.unclaimed.alertHours,
        openOffers: offers.filter((o) => o.status === 'sent' && (!o.expires_at || new Date(o.expires_at) > now)).length,
        weatherHold: Boolean(r.weather_hold_id),
        bandMin: cfg.pay.bandMinCentsPerHr,
        bandMax: cfg.pay.bandMaxCentsPerHr,
        pastBand: rate > cfg.pay.bandMaxCentsPerHr,
        address: r.address || null,
        ownerNote: r.owner_note,
        overrideReason: r.pay_override_reason,
      },
      events: events.map((e) => ({
        id: Number(e.id),
        event: e.event,
        actor: e.actor ?? e.actor_role ?? null,
        at: new Date(e.created_at).toISOString(),
        detail: e.from_state || e.to_state ? `${e.from_state ?? ''} to ${e.to_state ?? ''}`.trim() : '',
      })),
      offers: offers.map((o) => ({
        id: o.id,
        walker: o.walker,
        status: o.status === 'sent' && o.expires_at && new Date(o.expires_at) <= now ? 'expired' : o.status,
        expiresAt: o.expires_at ? new Date(o.expires_at).toISOString() : null,
        reason: o.reason,
        at: new Date(o.created_at).toISOString(),
      })),
      candidates,
    }
  })
}

/** The P-22 preview: pay and take per hour at a new rate. */
export function boostPreview(rateCentsPerHr: number, walkerMinutes: number, priceCents: number) {
  const pay = payFor(rateCentsPerHr, walkerMinutes)
  return { payCents: pay, takeCents: priceCents - pay, takePerHrCents: takePerHour(priceCents, pay, walkerMinutes) }
}

export const todayLocal = (cfg: Config, now = new Date()) => localDate(now, cfg.timezone)
