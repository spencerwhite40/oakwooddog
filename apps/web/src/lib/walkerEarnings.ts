import 'server-only'
import type { Config } from '@opc/config'
import { addLocalDays, localDate, payBreakdown, weekStartMonday, type PayBreakdown } from '@opc/core'
import { withUser, type Tx } from './db'

/**
 * W-09 earnings and W-10 pay detail. Read only, under the walker's own session (RLS limits every row to
 * them). Figures come from what the pay engine wrote: payout lines at completion, deductions from
 * release_shift and the no-show job. Payouts themselves (Stripe Connect, Phase 6) are not done here, so a
 * line with no payout yet reads as pending.
 */

export type EarningLine = {
  id: string
  shiftId: string | null
  kind: 'shift' | 'cancellation_pay'
  earnedOn: string
  payCents: number
  serviceName: string | null
  start: Date | null
  status: 'pending' | 'paid' | 'failed' | 'held' | 'carried'
}

export type DeductionLine = {
  id: string
  shiftId: string | null
  amountCents: number
  reason: string
  createdAt: Date
  serviceName: string | null
  start: Date | null
}

export type Earnings = {
  weekStart: string
  weekEnd: string
  prevWeek: string
  nextWeek: string | null
  lines: EarningLine[]
  deductions: DeductionLine[]
  grossCents: number
  deductionCents: number
  netCents: number
  pendingCents: number
  paidCents: number
  yearToDateCents: number
  walks: number
}

/** The Monday that starts the week holding `date` (or this week), always a real local date. */
export function weekOf(param: string | undefined, now: Date, tz: string): string {
  const today = localDate(now, tz)
  const asked = param && /^\d{4}-\d{2}-\d{2}$/.test(param) && !Number.isNaN(Date.parse(param)) ? param : today
  const start = weekStartMonday(asked > today ? today : asked)
  return start
}

export async function readEarnings(c: Tx, uid: string, weekStart: string, now: Date, cfg: Config): Promise<Earnings> {
  const weekEnd = addLocalDays(weekStart, 6)
  const tz = cfg.timezone
  const lines = (
    await c.query(
      `select pl.id, pl.shift_id, pl.kind, pl.earned_on::text as earned_on, pl.pay_cents, sv.name as service_name, s.scheduled_start,
              coalesce(po.status::text, 'pending') as status
         from public.payout_lines pl
         left join public.payouts po on po.id = pl.payout_id
         left join public.shifts s on s.id = pl.shift_id
         left join public.services sv on sv.id = s.service_id
        where pl.walker_id = $1 and pl.kind in ('shift', 'cancellation_pay')
          and pl.earned_on between $2::date and $3::date
        order by pl.earned_on desc, s.scheduled_start desc nulls last`,
      [uid, weekStart, weekEnd],
    )
  ).rows.map(
    (r): EarningLine => ({
      id: r.id,
      shiftId: r.shift_id,
      kind: r.kind,
      earnedOn: r.earned_on,
      payCents: r.pay_cents,
      serviceName: r.service_name,
      start: r.scheduled_start ? new Date(r.scheduled_start) : null,
      status: r.status,
    }),
  )
  const deductions = (
    await c.query(
      `select d.id, d.shift_id, d.amount_cents, d.reason, d.created_at, sv.name as service_name, s.scheduled_start
         from public.deductions d
         left join public.shifts s on s.id = d.shift_id
         left join public.services sv on sv.id = s.service_id
        where d.walker_id = $1 and d.waived_at is null
          and (d.created_at at time zone $4)::date between $2::date and $3::date
        order by d.created_at desc`,
      [uid, weekStart, weekEnd, tz],
    )
  ).rows.map(
    (r): DeductionLine => ({
      id: r.id,
      shiftId: r.shift_id,
      amountCents: r.amount_cents,
      reason: r.reason,
      createdAt: new Date(r.created_at),
      serviceName: r.service_name,
      start: r.scheduled_start ? new Date(r.scheduled_start) : null,
    }),
  )
  const yearStart = `${weekStart.slice(0, 4)}-01-01`
  const ytd = (
    await c.query(
      `select
         (select coalesce(sum(pay_cents), 0)::int from public.payout_lines
           where walker_id = $1 and kind in ('shift', 'cancellation_pay') and earned_on >= $2::date and earned_on <= $3::date) as earned,
         (select coalesce(sum(amount_cents), 0)::int from public.deductions
           where walker_id = $1 and waived_at is null and (created_at at time zone $4)::date between $2::date and $3::date) as deducted`,
      [uid, yearStart, weekEnd, tz],
    )
  ).rows[0]
  const grossCents = lines.reduce((s, l) => s + l.payCents, 0)
  const deductionCents = deductions.reduce((s, d) => s + d.amountCents, 0)
  const thisWeek = weekStartMonday(localDate(now, tz))
  return {
    weekStart,
    weekEnd,
    prevWeek: addLocalDays(weekStart, -7),
    nextWeek: weekStart < thisWeek ? addLocalDays(weekStart, 7) : null,
    lines,
    deductions,
    grossCents,
    deductionCents,
    netCents: grossCents - deductionCents,
    pendingCents: lines.filter((l) => l.status !== 'paid').reduce((s, l) => s + l.payCents, 0),
    paidCents: lines.filter((l) => l.status === 'paid').reduce((s, l) => s + l.payCents, 0),
    yearToDateCents: ytd.earned - ytd.deducted,
    walks: lines.filter((l) => l.kind === 'shift').length,
  }
}

export const loadEarnings = (uid: string, weekStart: string, cfg: Config, now = new Date()) =>
  withUser(uid, (c) => readEarnings(c, uid, weekStart, now, cfg))

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@\t])/, "'$1")}"` : s
}
const dollars = (cents: number) => (cents / 100).toFixed(2)

/** The year's lines as CSV for the walker's own records (W-09 export). Text cells are guarded against formulas. */
export async function earningsCsv(uid: string, year: number, cfg: Config): Promise<string> {
  return withUser(uid, async (c) => {
    const rows = (
      await c.query(
        `select pl.earned_on::text as day, pl.kind::text as kind, coalesce(sv.name, '') as service, pl.pay_cents as cents,
                coalesce(po.status::text, 'pending') as status
           from public.payout_lines pl
           left join public.payouts po on po.id = pl.payout_id
           left join public.shifts s on s.id = pl.shift_id
           left join public.services sv on sv.id = s.service_id
          where pl.walker_id = $1 and pl.kind in ('shift', 'cancellation_pay') and extract(year from pl.earned_on) = $2
         union all
         select (d.created_at at time zone $3)::date::text, 'deduction', coalesce(sv.name, ''), -d.amount_cents, 'applied'
           from public.deductions d
           left join public.shifts s on s.id = d.shift_id
           left join public.services sv on sv.id = s.service_id
          where d.walker_id = $1 and d.waived_at is null and extract(year from (d.created_at at time zone $3)) = $2
          order by 1, 2`,
        [uid, year, cfg.timezone],
      )
    ).rows
    const kindWords: Record<string, string> = { shift: 'Walk', cancellation_pay: 'Late cancel pay', deduction: 'Deduction' }
    const out = [['Date', 'Type', 'Service', 'Amount (USD)', 'Status'].join(',')]
    // The amount is our own number, so it is not formula-guarded (a deduction's minus sign stays a number).
    for (const r of rows) out.push([csvCell(r.day), csvCell(kindWords[r.kind] ?? r.kind), csvCell(r.service), dollars(r.cents), csvCell(r.status)].join(','))
    return out.join('\r\n') + '\r\n'
  })
}

// ---------- W-10 pay detail ----------

export type PayDetail = {
  shiftId: string
  serviceName: string
  start: Date
  state: string
  durationMin: number | null
  walkerMinutes: number | null
  lockedPayCents: number
  overrideCents: number | null
  /** Null for a walk they released: nothing was earned, only the deduction applies. */
  breakdown: PayBreakdown | null
  claimedAt: Date | null
  lines: { kind: string; payCents: number; earnedOn: string; status: string }[]
  deductions: { amountCents: number; reason: string; waived: boolean; waivedReason: string | null }[]
  walkedSeconds: number | null
  distanceM: number | null
  totalCents: number
}

export async function loadPayDetail(uid: string, shiftId: string, cfg: Config): Promise<PayDetail | null> {
  return withUser(uid, async (c) => {
    const own = (
      await c.query(
        `select exists (select 1 from public.payout_lines where walker_id = $1 and shift_id = $2)
             or exists (select 1 from public.deductions where walker_id = $1 and shift_id = $2) as mine`,
        [uid, shiftId],
      )
    ).rows[0].mine as boolean
    if (!own) return null
    // RLS shows the shift row only while it is still theirs. A walk they released (and were charged for)
    // comes from walker_penalty_shifts(), which gives just the time and the service.
    const s =
      (
        await c.query(
          `select s.id, s.state::text as state, s.scheduled_start, s.duration_min, s.walker_minutes, s.locked_pay_cents,
                  s.locked_rate_cents_per_hr, s.pay_override_cents, s.claimed_at, sv.name as service_name, ws.duration_s, ws.distance_m
             from public.shifts s
             left join public.services sv on sv.id = s.service_id
             left join public.walk_summaries ws on ws.shift_id = s.id
            where s.id = $1 and s.walker_id = $2`,
          [shiftId, uid],
        )
      ).rows[0] ??
      (
        await c.query(
          `select shift_id as id, 'released' as state, scheduled_start, null::int as duration_min, null::int as walker_minutes,
                  null::int as locked_pay_cents, null::int as locked_rate_cents_per_hr, null::int as pay_override_cents,
                  null::timestamptz as claimed_at, service_name, null::int as duration_s, null::int as distance_m
             from public.walker_penalty_shifts() where shift_id = $1`,
          [shiftId],
        )
      ).rows[0]
    if (!s) return null
    const lines = (
      await c.query(
        `select pl.kind::text as kind, pl.pay_cents, pl.earned_on::text as earned_on, coalesce(po.status::text, 'pending') as status
           from public.payout_lines pl left join public.payouts po on po.id = pl.payout_id
          where pl.walker_id = $1 and pl.shift_id = $2 and pl.kind in ('shift', 'cancellation_pay') order by pl.created_at`,
        [uid, shiftId],
      )
    ).rows
    const deductions = (
      await c.query(
        `select amount_cents, reason, waived_at is not null as waived, waived_reason from public.deductions
          where walker_id = $1 and shift_id = $2 order by created_at`,
        [uid, shiftId],
      )
    ).rows
    const start = new Date(s.scheduled_start)
    const rate = Number(s.locked_rate_cents_per_hr ?? 0)
    const pay = Number(s.pay_override_cents ?? s.locked_pay_cents ?? 0)
    const claimedAt = s.claimed_at ? new Date(s.claimed_at) : null
    const earned = lines.reduce((t: number, l: { pay_cents: number }) => t + l.pay_cents, 0)
    const taken = deductions.filter((d: { waived: boolean }) => !d.waived).reduce((t: number, d: { amount_cents: number }) => t + d.amount_cents, 0)
    return {
      shiftId,
      serviceName: s.service_name ?? 'Walk',
      start,
      state: s.state,
      durationMin: s.duration_min,
      walkerMinutes: s.walker_minutes,
      lockedPayCents: Number(s.locked_pay_cents ?? 0),
      overrideCents: s.pay_override_cents,
      breakdown:
        s.walker_minutes == null ? null : payBreakdown({ rateCentsPerHr: rate, payCents: pay, walkerMinutes: s.walker_minutes, start, at: claimedAt ?? start, cfg }),
      claimedAt,
      lines: lines.map((l: { kind: string; pay_cents: number; earned_on: string; status: string }) => ({
        kind: l.kind,
        payCents: l.pay_cents,
        earnedOn: l.earned_on,
        status: l.status,
      })),
      deductions: deductions.map((d: { amount_cents: number; reason: string; waived: boolean; waived_reason: string | null }) => ({
        amountCents: d.amount_cents,
        reason: d.reason,
        waived: d.waived,
        waivedReason: d.waived_reason,
      })),
      walkedSeconds: s.duration_s ?? null,
      distanceM: s.distance_m ?? null,
      totalCents: earned - taken,
    }
  })
}
