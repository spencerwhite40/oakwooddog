import 'server-only'
import { ErrorCode, err, localDate, ok, weekStartMonday, type Result } from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withUser, type Tx } from '@/lib/db'
import { underLimit } from '@/lib/rateLimit'
import { walkPhotoUrl } from '@/lib/walkPhotos'
import { cancelPreviews, changeBlock, type CancelPreview } from './walkChanges'

/**
 * Owner walk pages (WP-5.1, WP-5.3, WP-5.4, WP-5.6): O-06 list, O-05 report, O-04 live data and P-04 rating.
 * Every read runs as the owner under row-level security; walker names come through owner_walker_names, which
 * returns the first name and photo only.
 */

export const UPCOMING_STATES = ['open', 'claimed', 'arrived', 'walking', 'dropping_off'] as const
export const ACTIVE_STATES = ['arrived', 'walking', 'dropping_off'] as const
const PAGE = 40

export type WalkCard = {
  id: string
  start: string
  state: string
  serviceCode: string
  serviceName: string
  dogIds: string[]
  dogNames: string[]
  walker: { id: string; firstName: string } | null
  priceCents: number
  onHold: boolean
  rated: boolean
  cancel: CancelPreview | null
  canChange: boolean
}

export type WalkWeek = { weekOf: string; walks: WalkCard[] }

export const listInput = z.object({
  tab: z.enum(['upcoming', 'past']).default('upcoming'),
  dog: z.string().uuid().optional().catch(undefined),
  service: z.enum(['walk30', 'walk60', 'checkin15']).optional().catch(undefined),
  status: z.enum(['open', 'claimed', 'active', 'complete', 'cancelled', 'no_show']).optional().catch(undefined),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional().catch(undefined),
  limit: z.coerce.number().int().min(1).max(200).default(PAGE).catch(PAGE),
})
export type ListFilters = z.infer<typeof listInput>

export type WalkList = {
  weeks: WalkWeek[]
  total: number
  hasMore: boolean
  dogs: { id: string; name: string }[]
  months: string[]
  filters: ListFilters
}

const statusClause: Record<NonNullable<ListFilters['status']>, string> = {
  open: `s.state = 'open'`,
  claimed: `s.state = 'claimed'`,
  active: `s.state in ('arrived', 'walking', 'dropping_off')`,
  complete: `s.state = 'complete'`,
  cancelled: `s.state = 'cancelled'`,
  no_show: `s.state = 'no_show'`,
}

async function walkerNames(c: Tx, ids: string[]): Promise<Map<string, { id: string; firstName: string }>> {
  if (!ids.length) return new Map()
  const rows = (await c.query(`select shift_id, walker_id, first_name from public.owner_walker_names($1::uuid[])`, [ids])).rows
  return new Map(rows.map((r) => [r.shift_id as string, { id: r.walker_id as string, firstName: (r.first_name as string) ?? 'Your walker' }]))
}

async function myHousehold(c: Tx, ownerId: string): Promise<string | null> {
  return (await c.query(`select id from public.households where owner_id = $1 limit 1`, [ownerId])).rows[0]?.id ?? null
}

/** O-06: upcoming or past walks, newest week first for past and soonest first for upcoming, grouped by week. */
export async function listWalks(s: Session, raw: unknown, now = new Date()): Promise<WalkList | null> {
  const f = listInput.parse(raw ?? {})
  const cfg = await getConfig()
  const tz = cfg.timezone
  const base = await withUser(s.userId, async (c) => {
    const hh = await myHousehold(c, s.userId)
    if (!hh) return null
    const args: unknown[] = [hh]
    const where = [`s.household_id = $1`]
    if (f.tab === 'upcoming') where.push(`s.state in ('open', 'claimed', 'arrived', 'walking', 'dropping_off')`)
    else where.push(`s.state in ('complete', 'cancelled', 'no_show')`)
    if (f.dog) {
      args.push(f.dog)
      where.push(`$${args.length}::uuid = any (s.dog_ids)`)
    }
    if (f.service) {
      args.push(f.service)
      where.push(`sv.code = $${args.length}`)
    }
    if (f.status) where.push(statusClause[f.status])
    if (f.month) {
      args.push(f.month, tz)
      where.push(`to_char(s.scheduled_start at time zone $${args.length}, 'YYYY-MM') = $${args.length - 1}`)
    }
    const order = f.tab === 'upcoming' ? 'asc' : 'desc'
    args.push(f.limit + 1)
    const rows = (
      await c.query(
        `select s.id, s.scheduled_start, s.state, sv.code, sv.name, s.dog_ids, public.shift_price_cents(s.id) as customer_price_cents, s.weather_hold_id,
                coalesce((select array_agg(d.name order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '{}') as dog_names,
                exists (select 1 from public.walker_ratings r where r.shift_id = s.id) as rated,
                count(*) over ()::int as total
           from public.shifts s join public.services sv on sv.id = s.service_id
          where ${where.join(' and ')}
          order by s.scheduled_start ${order} limit $${args.length}`,
        args,
      )
    ).rows
    const names = await walkerNames(
      c,
      rows.map((r) => r.id),
    )
    const dogs = (await c.query(`select id, name from public.dogs where household_id = $1 and not archived order by name`, [hh])).rows
    const months = (
      await c.query(
        `select distinct to_char(scheduled_start at time zone $2, 'YYYY-MM') m from public.shifts where household_id = $1 order by 1 desc limit 24`,
        [hh, tz],
      )
    ).rows.map((r) => r.m as string)
    return { rows, names, dogs, months }
  })
  if (!base) return null
  const more = base.rows.length > f.limit
  const rows = base.rows.slice(0, f.limit)
  const previews = f.tab === 'upcoming' ? await cancelPreviews(s, rows.map((r) => r.id), now) : {}
  const weeks: WalkWeek[] = []
  for (const r of rows) {
    const start = new Date(r.scheduled_start)
    const weekOf = weekStartMonday(localDate(start, tz))
    const card: WalkCard = {
      id: r.id,
      start: start.toISOString(),
      state: r.state,
      serviceCode: r.code,
      serviceName: r.name,
      dogIds: r.dog_ids,
      dogNames: r.dog_names,
      walker: base.names.get(r.id) ?? null,
      priceCents: r.customer_price_cents,
      onHold: r.weather_hold_id != null,
      rated: r.rated,
      cancel: previews[r.id] ?? null,
      canChange: changeBlock({ state: r.state, scheduled_start: start, weather_hold_id: r.weather_hold_id }, now) === null,
    }
    const last = weeks.at(-1)
    if (last && last.weekOf === weekOf) last.walks.push(card)
    else weeks.push({ weekOf, walks: [card] })
  }
  return {
    weeks,
    total: rows[0]?.total ?? 0,
    hasMore: more,
    dogs: base.dogs.map((d) => ({ id: d.id, name: d.name })),
    months: base.months,
    filters: f,
  }
}

// ---------- O-05 walk report ----------

export type WalkPhoto = { kind: 'halfway' | 'dropoff'; url: string | null; note: string; at: string }
export type WalkStep = { key: 'arrived' | 'walking' | 'halfway' | 'home'; label: string; at: string | null }

export type WalkDetail = {
  id: string
  start: string
  state: string
  serviceCode: string
  serviceName: string
  durationMin: number
  dogIds: string[]
  dogNames: string[]
  walker: { id: string; firstName: string } | null
  priceCents: number
  ownerFeeCents: number
  cancelFeeCents: number
  cancelCreditCents: number
  cancelRefundCents: number
  onHold: boolean
  steps: WalkStep[]
  startedAt: string | null
  endedAt: string | null
  summary: { distanceM: number; durationS: number; points: [number, number][]; gpsGaps: number } | null
  home: { lat: number; lng: number } | null
  photos: WalkPhoto[]
  walkerNote: string | null
  order: { id: string; description: string | null; amountCents: number; creditCents: number; cardCents: number; receiptUrl: string | null; lines: { description: string; amountCents: number }[] } | null
  rating: { stars: number; tags: string[] } | null
  ratingSkipped: boolean
  canRate: boolean
  cancel: CancelPreview | null
  canChange: boolean
  threadId: string | null
}

/** "lat,lng;lat,lng" from submit_dropoff into number pairs; anything malformed is dropped. */
export function parsePolyline(poly: string | null | undefined): [number, number][] {
  if (!poly) return []
  const out: [number, number][] = []
  for (const part of poly.split(';')) {
    const [a, b] = part.split(',').map(Number)
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a!) <= 90 && Math.abs(b!) <= 180) out.push([a!, b!])
  }
  return out
}

export function walkSteps(sh: { arrived_at: Date | null; walk_started_at: Date | null; halfway_done_at: Date | null; returned_at: Date | null; dropoff_at?: Date | null }): WalkStep[] {
  const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null)
  return [
    { key: 'arrived', label: 'Arrived', at: iso(sh.arrived_at) },
    { key: 'walking', label: 'Walking', at: iso(sh.walk_started_at) },
    { key: 'halfway', label: 'Halfway', at: iso(sh.halfway_done_at) },
    { key: 'home', label: 'Heading home', at: iso(sh.returned_at ?? sh.dropoff_at ?? null) },
  ]
}

const idSchema = z.string().uuid()

/** O-05. Null when the walk is not this owner's (the page answers 404). */
export async function loadWalk(s: Session, id: string, now = new Date()): Promise<WalkDetail | null> {
  if (!idSchema.safeParse(id).success) return null
  const d = await withUser(s.userId, async (c) => {
    const sh = (
      await c.query(
        `select s.*, sv.code, sv.name as service_name,
                coalesce((select array_agg(d.name order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '{}') as dog_names,
                h.lat, h.lng
           from public.shift_rows s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
          where s.id = $1 and h.owner_id = $2`,
        [id, s.userId],
      )
    ).rows[0]
    if (!sh) return null
    const names = await walkerNames(c, [id])
    const summary = (await c.query(`select distance_m, duration_s, polyline, gps_gaps from public.walk_summaries where shift_id = $1`, [id])).rows[0]
    const updates = (await c.query(`select kind, photo_path, note, submitted_at from public.walk_updates where shift_id = $1 order by submitted_at`, [id])).rows
    const order = sh.order_id
      ? (await c.query(`select id, description, amount_cents, credit_applied_cents, card_cents, receipt_url, kind from public.orders where id = $1`, [sh.order_id])).rows[0]
      : null
    const lines = order
      ? (await c.query(`select description, amount_cents from public.order_lines where order_id = $1 and (shift_id = $2 or shift_id is null) order by created_at, id`, [order.id, id])).rows
      : []
    const rating = (await c.query(`select stars, tags from public.walker_ratings where shift_id = $1`, [id])).rows[0]
    const skipped = (await c.query(`select 1 from public.rating_skips where shift_id = $1`, [id])).rows.length > 0
    const thread = (await c.query(`select id from public.chat_threads where shift_id = $1 order by created_at desc limit 1`, [id])).rows[0]
    return { sh, names, summary, updates, order, lines, rating, skipped, thread }
  })
  if (!d) return null
  const { sh } = d
  const start = new Date(sh.scheduled_start)
  const canChange = changeBlock({ state: sh.state, scheduled_start: start, weather_hold_id: sh.weather_hold_id }, now) === null
  const cancel = canChange ? ((await cancelPreviews(s, [id], now))[id] ?? null) : null
  const dropoff = d.updates.find((u) => u.kind === 'dropoff')
  return {
    id,
    start: start.toISOString(),
    state: sh.state,
    serviceCode: sh.code,
    serviceName: sh.service_name,
    durationMin: sh.duration_min,
    dogIds: sh.dog_ids,
    dogNames: sh.dog_names,
    walker: d.names.get(id) ?? null,
    priceCents: sh.customer_price_cents,
    ownerFeeCents: sh.owner_fee_cents,
    cancelFeeCents: sh.cancel_fee_cents,
    cancelCreditCents: sh.cancel_credit_cents,
    cancelRefundCents: sh.cancel_refund_cents,
    onHold: sh.weather_hold_id != null,
    steps: walkSteps(sh),
    startedAt: sh.walk_started_at ? new Date(sh.walk_started_at).toISOString() : null,
    endedAt: sh.dropoff_at ? new Date(sh.dropoff_at).toISOString() : null,
    summary: d.summary
      ? { distanceM: d.summary.distance_m, durationS: d.summary.duration_s, points: parsePolyline(d.summary.polyline), gpsGaps: d.summary.gps_gaps }
      : null,
    home: sh.lat == null ? null : { lat: sh.lat, lng: sh.lng },
    photos: d.updates.map((u) => ({ kind: u.kind, url: walkPhotoUrl(u.photo_path), note: u.note, at: new Date(u.submitted_at).toISOString() })),
    walkerNote: dropoff?.note ?? null,
    order: d.order
      ? {
          id: d.order.id,
          description: d.order.description,
          amountCents: d.order.amount_cents,
          creditCents: d.order.credit_applied_cents,
          cardCents: d.order.card_cents,
          receiptUrl: d.order.receipt_url,
          lines: d.lines.map((l) => ({ description: l.description, amountCents: l.amount_cents })),
        }
      : null,
    rating: d.rating ? { stars: d.rating.stars, tags: d.rating.tags } : null,
    ratingSkipped: d.skipped,
    canRate: sh.state === 'complete' && !d.rating,
    cancel,
    canChange,
    threadId: d.thread?.id ?? null,
  }
}

// ---------- O-04 live ----------

export type LiveData = {
  id: string
  state: string
  start: string
  dogNames: string[]
  walker: { id: string; firstName: string } | null
  steps: WalkStep[]
  current: WalkStep['key'] | null
  /** Only from arrival on; empty before. */
  points: { lat: number; lng: number; at: string }[]
  latest: { lat: number; lng: number; at: string; ageS: number } | null
  home: { lat: number; lng: number } | null
  photos: WalkPhoto[]
  halfwayDueAt: string | null
  threadId: string | null
  done: boolean
  serverTime: string
}

export function currentStep(steps: WalkStep[], state: string): WalkStep['key'] | null {
  if (state === 'dropping_off' || state === 'complete') return 'home'
  const reached = steps.filter((x) => x.at).map((x) => x.key)
  return (reached.at(-1) as WalkStep['key'] | undefined) ?? null
}

/** The owner-scoped data the live page polls (/api/owner/walks/[id]/live). Null for another household's walk. */
export async function liveData(s: Session, id: string, since: string | null = null, now = new Date()): Promise<LiveData | null> {
  if (!idSchema.safeParse(id).success) return null
  const sinceAt = since && !Number.isNaN(Date.parse(since)) ? new Date(since) : null
  return withUser(s.userId, async (c) => {
    const sh = (
      await c.query(
        `select s.id, s.state, s.scheduled_start, s.arrived_at, s.walk_started_at, s.halfway_done_at, s.halfway_due_at, s.returned_at, s.dropoff_at,
                coalesce((select array_agg(d.name order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '{}') as dog_names, h.lat, h.lng
           from public.shifts s join public.households h on h.id = s.household_id where s.id = $1 and h.owner_id = $2`,
        [id, s.userId],
      )
    ).rows[0]
    if (!sh) return null
    const names = await walkerNames(c, [id])
    // owner_live_points returns nothing before arrival, whatever the table holds.
    const pts = (await c.query(`select lat, lng, recorded_at from public.owner_live_points($1, $2)`, [id, sinceAt])).rows
    const lastRow = sinceAt && !pts.length ? (await c.query(`select lat, lng, recorded_at from public.owner_live_points($1, null) order by recorded_at desc limit 1`, [id])).rows[0] : pts.at(-1)
    const updates = (await c.query(`select kind, photo_path, note, submitted_at from public.walk_updates where shift_id = $1 order by submitted_at`, [id])).rows
    const thread = (await c.query(`select id from public.chat_threads where shift_id = $1 order by created_at desc limit 1`, [id])).rows[0]
    const steps = walkSteps(sh)
    return {
      id,
      state: sh.state,
      start: new Date(sh.scheduled_start).toISOString(),
      dogNames: sh.dog_names,
      walker: names.get(id) ?? null,
      steps,
      current: currentStep(steps, sh.state),
      points: pts.map((p) => ({ lat: p.lat, lng: p.lng, at: new Date(p.recorded_at).toISOString() })),
      latest: lastRow
        ? { lat: lastRow.lat, lng: lastRow.lng, at: new Date(lastRow.recorded_at).toISOString(), ageS: Math.max(0, Math.round((now.getTime() - new Date(lastRow.recorded_at).getTime()) / 1000)) }
        : null,
      home: sh.lat == null ? null : { lat: sh.lat, lng: sh.lng },
      photos: updates.map((u) => ({ kind: u.kind, url: walkPhotoUrl(u.photo_path), note: u.note, at: new Date(u.submitted_at).toISOString() })),
      halfwayDueAt: sh.halfway_due_at && !sh.halfway_done_at ? new Date(sh.halfway_due_at).toISOString() : null,
      threadId: thread?.id ?? null,
      done: ['complete', 'cancelled', 'no_show'].includes(sh.state),
      serverTime: now.toISOString(),
    }
  })
}

// ---------- P-04 rating ----------

export const RATING_TAGS = ['On time', 'Friendly', 'Great photos', 'Took good care'] as const

export const rateInput = z.object({
  shiftId: z.string().uuid(),
  stars: z.coerce.number().int().min(1).max(5),
  tags: z.array(z.enum(RATING_TAGS)).max(RATING_TAGS.length).default([]),
  note: z.string().trim().max(1000).optional().transform((v) => v || null),
})

export async function rateWalk(s: Session, raw: unknown): Promise<Result<true>> {
  const i = rateInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'Pick 1 to 5 stars.')
  if (!(await underLimit('rate_walk', s.userId, 20, 3600))) return err(ErrorCode.RATE_LIMITED, 'Too many tries. Wait a little and try again.')
  const r = await withUser(s.userId, async (c) => (await c.query(`select public.rate_walker($1, $2, $3, $4) r`, [i.data.shiftId, i.data.stars, i.data.tags, i.data.note])).rows[0].r)
  if (!r.ok) {
    if (r.code === 'ALREADY_RATED') return err(ErrorCode.ALREADY_RATED, 'You already rated this walk. Thank you.')
    if (r.code === 'FORBIDDEN' || r.code === 'NOT_FOUND') return err(ErrorCode.NOT_FOUND, 'We could not find that walk.')
    return err(r.code, r.message)
  }
  return ok(true)
}

export async function skipRating(s: Session, raw: unknown): Promise<Result<true>> {
  const i = z.object({ shiftId: z.string().uuid() }).safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'We could not find that walk.')
  try {
    await withUser(s.userId, (c) => c.query(`insert into public.rating_skips (shift_id, owner_id) values ($1, $2) on conflict do nothing`, [i.data.shiftId, s.userId]))
  } catch {
    return err(ErrorCode.NOT_FOUND, 'We could not find that walk.')
  }
  return ok(true)
}
