import 'server-only'
import { readExternalBusy } from '@/server/calendar'
import type { Config, ServiceCode, SizeClass } from '@opc/config'
import {
  autoBookContext,
  rankAutoBookWalkers,
  recomputePostedPay,
  type AutoBookRule,
  type Interval,
  type PayDog,
  type Visit,
  type WalkerCandidate,
} from '@opc/core'
import { withService, type Tx } from './db'
import { getConfig } from './config'

/**
 * Scheduled walker jobs (WP-3.3, WP-3.7, WP-3.8, WP-3.16). Each runs as the service role: these are trusted
 * system steps with no signed-in user, triggered only by the cron routes behind CRON_SECRET. Each job takes a
 * transaction-level advisory lock, so two overlapping runs never both work (the second reports skipped),
 * and the lock holds through a transaction pooler.
 */

type Skipped = { skipped: true }
const tryLock = async (c: Tx, name: string) =>
  (await c.query(`select pg_try_advisory_xact_lock(hashtextextended($1, 0)) as ok`, [`job:${name}`])).rows[0].ok as boolean

const ACTIVE_STATES = ['claimed', 'arrived', 'walking', 'dropping_off'] as const

// ---------- WP-3.3 / E4: recompute posted pay ----------

export type PayJobResult = { checked: number; changed: number; floorAlerts: number; favoriteNotices: number }

type PayRow = {
  id: string
  scheduled_start: Date
  duration_min: number
  customer_price_cents: number
  dog_ids: string[]
  max_size_class: SizeClass
  posted_pay_cents: number | null
  posted_rate_cents_per_hr: number | null
  distance: string | number | null
}

/** Each dog's size class and the average of its last 5 ratings (E3 inputs). */
async function payDogs(c: Tx, dogIds: string[]): Promise<Map<string, { size: SizeClass | null; avg: number | null }>> {
  const out = new Map<string, { size: SizeClass | null; avg: number | null }>()
  if (!dogIds.length) return out
  const rows = (
    await c.query(
      `select d.id, d.size_class,
              (select avg(x.stars)::float from (select r.stars from public.dog_ratings r where r.dog_id = d.id order by r.created_at desc limit 5) x) as avg
         from public.dogs d where d.id = any ($1::uuid[])`,
      [dogIds],
    )
  ).rows
  for (const r of rows) out.set(r.id, { size: r.size_class, avg: r.avg == null ? null : Number(r.avg) })
  return out
}

async function priceRows(c: Tx, rows: PayRow[], now: Date, cfg: Config, opts: { reset?: boolean } = {}) {
  const dogs = await payDogs(c, [...new Set(rows.flatMap((r) => r.dog_ids))])
  const res: PayJobResult = { checked: rows.length, changed: 0, floorAlerts: 0, favoriteNotices: 0 }
  for (const r of rows) {
    const payDogsList: PayDog[] = r.dog_ids.map((id) => ({
      sizeClass: dogs.get(id)?.size ?? r.max_size_class,
      avgStars: dogs.get(id)?.avg ?? null,
    }))
    const previous =
      opts.reset || r.posted_rate_cents_per_hr == null || r.posted_pay_cents == null
        ? null
        : { rateCentsPerHr: r.posted_rate_cents_per_hr, payCents: r.posted_pay_cents }
    const { next, changed } = recomputePostedPay(
      previous,
      {
        start: new Date(r.scheduled_start),
        durationMin: r.duration_min,
        customerPriceCents: r.customer_price_cents,
        dogs: payDogsList.length ? payDogsList : [{ sizeClass: r.max_size_class, avgStars: null }],
        distanceMiles: Number(r.distance ?? 0),
      },
      now,
      cfg,
    )
    if (!changed) continue
    res.changed++
    await c.query(
      `update public.shifts set posted_pay_cents = $2, posted_rate_cents_per_hr = $3, take_floor_applied = $4 where id = $1 and state = 'open'`,
      [r.id, next.payCents, next.rateCentsPerHr, next.takeFloorApplied],
    )
    await c.query(
      `insert into public.pay_history (shift_id, rate_cents_per_hr, pay_cents, computed_at) values ($1, $2, $3, $4) on conflict do nothing`,
      [r.id, next.rateCentsPerHr, next.payCents, now],
    )
    if (next.takeFloorApplied) {
      res.floorAlerts++
      await c.query(`select public.outbox(null, 'take_floor_applied', $1, now(), $2, 'admins')`, [
        { shift_id: r.id, rate_cents_per_hr: next.rateCentsPerHr },
        `take-floor:${r.id}`,
      ])
    }
    if (previous && next.rateCentsPerHr > previous.rateCentsPerHr) {
      const fans = (await c.query(`select walker_id from public.shift_favorites where shift_id = $1`, [r.id])).rows
      for (const f of fans) {
        res.favoriteNotices++
        await c.query(`select public.outbox($1, 'pay_increased', $2, now(), $3)`, [
          f.walker_id,
          { shift_id: r.id, hourlyCents: next.rateCentsPerHr },
          `pay-up:${r.id}:${next.rateCentsPerHr}:${f.walker_id}`,
        ])
      }
    }
  }
  return res
}

const PAY_SELECT = `select s.id, s.scheduled_start, s.duration_min, s.customer_price_cents, s.dog_ids, s.max_size_class,
       s.posted_pay_cents, s.posted_rate_cents_per_hr, h.distance_miles_from_oakwood as distance
  from public.shifts s join public.households h on h.id = s.household_id`

/** E4 for every open shift. `now` is injectable so tests can advance the clock. */
export async function runPayJob(now = new Date(), cfg?: Config): Promise<PayJobResult | Skipped> {
  const config = cfg ?? (await getConfig())
  return withService(async (c) => {
    if (!(await tryLock(c, 'pay'))) return { skipped: true as const }
    const rows: PayRow[] = (
      await c.query(`${PAY_SELECT} where s.state = 'open' and s.scheduled_start > $1 order by s.scheduled_start for update of s skip locked`, [now])
    ).rows
    return priceRows(c, rows, now, config)
  })
}

/** Price one open shift from scratch, inside the caller's transaction (after a dog-count change). */
export async function repriceShift(c: Tx, shiftId: string, now: Date, cfg: Config) {
  const rows: PayRow[] = (await c.query(`${PAY_SELECT} where s.id = $1 and s.state = 'open' for update of s`, [shiftId])).rows
  return priceRows(c, rows, now, cfg, { reset: true })
}

export type NoPenaltyReason = 'dog_count_changed' | 'rescheduled' | 'service_changed'

/**
 * E6 and E11: the owner changed a walk, so its walker (if any) is released with no deduction and no strike,
 * and the walk re-posts with pay computed from scratch. Service role: the owner-side flow calls this inside
 * its own trusted step after it has checked the owner.
 */
export async function releaseWithoutPenalty(shiftId: string, reason: NoPenaltyReason, now = new Date()) {
  const cfg = await getConfig()
  return withService(async (c) => {
    const r = (await c.query(`select public.system_release_shift($1, $2) as r`, [shiftId, reason])).rows[0].r
    if (!r.ok) return r as { ok: false; code: string; message: string }
    await repriceShift(c, shiftId, now, cfg)
    return r as { ok: true; data: { released_walker: string | null } }
  })
}

// ---------- WP-3.8 / E5: auto-book ----------

type CandidateLoad = { walkers: WalkerCandidate[]; shiftsByWalker: Record<string, Interval[]> }

/** Every walker who could take an open shift, in the shape `eligibility.ts` expects. */
export async function loadCandidates(c: Tx, now: Date, cfg: Config, opts: { onlyAutoBook?: boolean; walkerIds?: string[] } = {}): Promise<CandidateLoad> {
  const ws = (
    await c.query(
      `select p.id, p.status, w.approved_at is not null as approved,
              coalesce(w.agreement_version, 0) >= coalesce($1::int, public.cfg_int('legal', 'walkerAgreementVersion'), 1) as agreement_current,
              (w.training_completed_at is not null and coalesce(w.training_version, 0) >= $2) as training_current,
              w.paused, w.home_lat, w.home_lng, w.max_dogs, w.max_size_class,
              r.walker_id is not null as has_rule, r.enabled, r.service_codes, r.min_rate_cents_per_hr, r.max_distance_miles,
              r.max_dogs as rule_max_dogs, r.max_size_class as rule_max_size, r.only_within_availability,
              r.earliest_hours_ahead, r.max_shifts_per_day
         from public.profiles p
         join public.walker_profiles w on w.user_id = p.id
         left join public.auto_book_rules r on r.walker_id = p.id
        where public.is_walker_account(p.id) and not w.demo and p.deleted_at is null
          and ($3::boolean is false or (r.enabled and p.status = 'active'))
          and ($4::uuid[] is null or p.id = any ($4::uuid[]))
        order by p.id`,
      [null, cfg.training.version, opts.onlyAutoBook ?? false, opts.walkerIds ?? null],
    )
  ).rows
  const ids = ws.map((w) => w.id as string)
  if (!ids.length) return { walkers: [], shiftsByWalker: {} }
  const avail = (
    await c.query(
      `select walker_id, weekday, to_char(start_local_time, 'HH24:MI') as s, to_char(end_local_time, 'HH24:MI') as e
         from public.availability where walker_id = any ($1::uuid[]) order by weekday, start_local_time`,
      [ids],
    )
  ).rows
  const blocks = (await c.query(`select household_id, walker_id from public.household_walker_blocks where walker_id = any ($1::uuid[])`, [ids])).rows
  const held = (
    await c.query(
      `select s.walker_id, s.scheduled_start, s.duration_min, s.state, h.lat, h.lng from public.shifts s
         left join public.households h on h.id = s.household_id
        where s.walker_id = any ($1::uuid[]) and s.state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')
          and s.scheduled_start > $2::timestamptz - interval '2 days' and s.scheduled_start < $2::timestamptz + interval '16 days'`,
      [ids, now],
    )
  ).rows
  const shiftsByWalker: Record<string, Interval[]> = Object.fromEntries(ids.map((id) => [id, []]))
  const active: Record<string, (Interval & { home: { lat: number; lng: number } | null })[]> = Object.fromEntries(ids.map((id) => [id, []]))
  for (const h of held) {
    const iv = {
      start: new Date(h.scheduled_start),
      end: new Date(new Date(h.scheduled_start).getTime() + h.duration_min * 60_000),
      home: h.lat == null || h.lng == null ? null : { lat: h.lat as number, lng: h.lng as number },
    }
    shiftsByWalker[h.walker_id]!.push(iv)
    if ((ACTIVE_STATES as readonly string[]).includes(h.state)) active[h.walker_id]!.push(iv)
  }
  // Busy times from walkers' own calendars count as held time, so auto-book never books over them.
  const busy = await readExternalBusy(c, ids, new Date(now.getTime() - 2 * 86_400_000), new Date(now.getTime() + 16 * 86_400_000))
  for (const [wid, blocks] of Object.entries(busy)) active[wid]?.push(...blocks.map((b) => ({ ...b, home: null })))
  const walkers: WalkerCandidate[] = ws.map((w) => {
    const rule: AutoBookRule | null = w.has_rule
      ? {
          enabled: w.enabled,
          serviceCodes: w.service_codes as ServiceCode[],
          minRateCentsPerHr: w.min_rate_cents_per_hr,
          maxDistanceMiles: Number(w.max_distance_miles),
          maxDogs: w.rule_max_dogs,
          maxSizeClass: w.rule_max_size,
          onlyWithinAvailability: w.only_within_availability,
          earliestHoursAhead: Number(w.earliest_hours_ahead),
          maxShiftsPerDay: w.max_shifts_per_day,
        }
      : null
    return {
      id: w.id,
      status: w.status,
      approved: w.approved,
      agreementCurrent: w.agreement_current,
      trainingCurrent: w.training_current,
      paused: w.paused,
      home: w.home_lat == null || w.home_lng == null ? null : { lat: w.home_lat, lng: w.home_lng },
      maxDogs: w.max_dogs,
      maxSizeClass: w.max_size_class,
      availability: avail.filter((a) => a.walker_id === w.id).map((a) => ({ weekday: a.weekday, start: a.s, end: a.e })),
      blockedHouseholdIds: blocks.filter((b) => b.walker_id === w.id).map((b) => b.household_id),
      claimed: active[w.id]!,
      rule,
    }
  })
  return { walkers, shiftsByWalker }
}

export type OpenVisit = Visit & { id: string; postedRateCentsPerHr: number }

export async function loadOpenVisits(c: Tx, now: Date, opts: { from?: Date; to?: Date } = {}): Promise<OpenVisit[]> {
  const rows = (
    await c.query(
      `select s.id, sv.code, s.household_id, s.scheduled_start, s.duration_min, s.dog_count, s.max_size_class,
              s.posted_rate_cents_per_hr, h.lat, h.lng, h.in_service_area
         from public.shifts s
         join public.services sv on sv.id = s.service_id
         join public.households h on h.id = s.household_id
        where s.state = 'open' and s.scheduled_start > $1 and s.posted_rate_cents_per_hr is not null
          and h.lat is not null and h.lng is not null
          and ($2::timestamptz is null or s.scheduled_start >= $2) and ($3::timestamptz is null or s.scheduled_start < $3)
        order by s.scheduled_start, s.id`,
      [now, opts.from ?? null, opts.to ?? null],
    )
  ).rows
  return rows.map((r) => ({
    id: r.id,
    householdId: r.household_id,
    service: r.code,
    start: new Date(r.scheduled_start),
    durationMin: r.duration_min,
    dogCount: r.dog_count,
    maxSizeClass: r.max_size_class,
    home: { lat: r.lat, lng: r.lng },
    inServiceArea: r.in_service_area,
    postedRateCentsPerHr: r.posted_rate_cents_per_hr,
  }))
}

export type AutoBookResult = { checked: number; booked: { shiftId: string; walkerId: string }[] }

/** E5: for each open shift, soonest first, claim it for the best matching walker through claim_shift_internal. */
export async function runAutoBookJob(now = new Date(), cfg?: Config): Promise<AutoBookResult | Skipped> {
  const config = cfg ?? (await getConfig())
  return withService(async (c) => {
    if (!(await tryLock(c, 'autobook'))) return { skipped: true as const }
    const { walkers, shiftsByWalker } = await loadCandidates(c, now, config, { onlyAutoBook: true })
    const visits = walkers.length ? await loadOpenVisits(c, now) : []
    const booked: AutoBookResult['booked'] = []
    for (const v of visits) {
      const ctx = autoBookContext(v, v.postedRateCentsPerHr, shiftsByWalker, now, config.timezone)
      for (const w of rankAutoBookWalkers(v, walkers, now, config, ctx)) {
        await c.query('savepoint autobook')
        let r: { ok: boolean; code?: string }
        try {
          r = (await c.query(`select public.claim_shift_internal($1, $2, 'auto_book') as r`, [v.id, w.id])).rows[0].r
          await c.query('release savepoint autobook')
        } catch (e) {
          await c.query('rollback to savepoint autobook')
          console.error('[autobook] claim failed', v.id, (e as Error).message)
          continue
        }
        if (r.ok) {
          const iv = { start: v.start, end: new Date(v.start.getTime() + v.durationMin * 60_000) }
          w.claimed.push(iv)
          shiftsByWalker[w.id]!.push(iv)
          booked.push({ shiftId: v.id, walkerId: w.id })
          break
        }
        if (r.code === 'ALREADY_CLAIMED' || r.code === 'NOT_FOUND' || r.code === 'TOO_SOON') break
      }
    }
    return { checked: visits.length, booked }
  })
}

// ---------- WP-3.16 and WP-3.7: SQL sweeps ----------

export type UnclaimedResult = { alerted: number; noticed: number; cancelled: number }

/** E10: admin alert at 6 hours, owner notice at 3 hours, cancel with a full credit at 60 minutes (outbox rows in SQL). */
export async function runUnclaimedJob(): Promise<UnclaimedResult | Skipped> {
  return withService(async (c) => {
    if (!(await tryLock(c, 'unclaimed'))) return { skipped: true as const }
    return (await c.query(`select public.auto_cancel_unclaimed() as r`)).rows[0].r as UnclaimedResult
  })
}

/** E6 no-show sweep: $25 and a strike, full owner credit, admin task, deactivation check. */
export async function runNoShowJob(): Promise<{ marked: number } | Skipped> {
  return withService(async (c) => {
    if (!(await tryLock(c, 'no-shows'))) return { skipped: true as const }
    return { marked: (await c.query(`select public.system_mark_no_shows() as n`)).rows[0].n as number }
  })
}
