import 'server-only'
import type { Config } from '@opc/config'
import { addLocalDays, localDate, marginReport, previousPayPeriod, weekStartMonday, zonedToUtc, type MarginReport } from '@opc/core'
import { marginRows } from '@/lib/alerts'
import { withUser, type Tx } from '@/lib/db'

/**
 * D-09 payouts and pay (WP-6.2, 6.3, 6.8): the week's batch, the walker pay table, its pay lines with
 * cancellation pay and deductions, the week's margin, and the accounting and year-end exports.
 * Read as the signed-in admin; RLS and the definer functions check the role.
 */

export type BatchSummary = { periodStart: string; periodEnd: string; payouts: number; netCents: number; paid: number; waiting: number; failed: number; held: number; approvedAt: string | null }

export type PayoutRow = {
  id: string
  walkerId: string
  walkerName: string
  walkerStatus: string
  grossCents: number
  deductionCents: number
  carryInCents: number
  carryOutCents: number
  netCents: number
  status: string
  attempts: number
  failureReason: string | null
  nextRetryAt: string | null
  approvedAt: string | null
  paidAt: string | null
  manualReason: string | null
  payoutsEnabled: boolean
}

export type PayLineRow = { id: string; walkerName: string; kind: string; day: string; service: string | null; payCents: number; deductionCents: number; shiftId: string | null }

export type PayoutsScreen = {
  periodStart: string
  periodEnd: string
  batches: BatchSummary[]
  payouts: PayoutRow[]
  lines: PayLineRow[]
  margin: MarginReport
}

const name = (f: string | null, l: string | null) => [f, l].filter(Boolean).join(' ') || 'Walker'

/** A valid Monday, or the latest built (or due) pay week. */
export function pickPeriod(raw: string | undefined, now: Date, tz: string): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw))) return weekStartMonday(raw)
  return previousPayPeriod(now, tz).start
}

async function readBatches(c: Tx): Promise<BatchSummary[]> {
  return (
    await c.query(
      `select period_start::text as period_start, period_end::text as period_end, count(*)::int as payouts, coalesce(sum(net_cents), 0)::int as net,
              count(*) filter (where status = 'paid')::int as paid, count(*) filter (where status = 'pending')::int as waiting,
              count(*) filter (where status = 'failed')::int as failed, count(*) filter (where status::text = 'held')::int as held,
              max(approved_at) as approved_at
         from public.payouts group by period_start, period_end order by period_start desc limit 12`,
    )
  ).rows.map((r) => ({
    periodStart: r.period_start,
    periodEnd: r.period_end,
    payouts: r.payouts,
    netCents: r.net,
    paid: r.paid,
    waiting: r.waiting,
    failed: r.failed,
    held: r.held,
    approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
  }))
}

export async function loadPayoutsScreen(adminId: string, periodStart: string, cfg: Config): Promise<PayoutsScreen> {
  const periodEnd = addLocalDays(periodStart, 6)
  return withUser(adminId, async (c) => {
    const batches = await readBatches(c)
    const payouts = (
      await c.query(
        `select po.id, po.walker_id, p.first_name, p.last_name, p.status::text as walker_status, po.gross_cents, po.deduction_cents, po.carry_in_cents,
                po.carry_out_cents, po.net_cents, po.status::text as status, po.attempts, po.failure_reason, po.next_retry_at, po.approved_at, po.paid_at,
                po.manual_reason, w.payouts_enabled
           from public.payouts po join public.profiles p on p.id = po.walker_id join public.walker_profiles w on w.user_id = po.walker_id
          where po.period_start = $1 order by p.first_name, p.last_name`,
        [periodStart],
      )
    ).rows.map(
      (r): PayoutRow => ({
        id: r.id,
        walkerId: r.walker_id,
        walkerName: name(r.first_name, r.last_name),
        walkerStatus: r.walker_status,
        grossCents: r.gross_cents,
        deductionCents: r.deduction_cents,
        carryInCents: r.carry_in_cents,
        carryOutCents: r.carry_out_cents,
        netCents: r.net_cents,
        status: r.status,
        attempts: r.attempts,
        failureReason: r.failure_reason,
        nextRetryAt: r.next_retry_at ? new Date(r.next_retry_at).toISOString() : null,
        approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
        paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
        manualReason: r.manual_reason,
        payoutsEnabled: r.payouts_enabled,
      }),
    )
    const lines = (
      await c.query(
        `select pl.id, p.first_name, p.last_name, pl.kind::text as kind, pl.earned_on::text as day, sv.name as service, pl.pay_cents, pl.deduction_cents, pl.shift_id
           from public.payout_lines pl join public.payouts po on po.id = pl.payout_id join public.profiles p on p.id = pl.walker_id
           left join public.shifts s on s.id = pl.shift_id left join public.services sv on sv.id = s.service_id
          where po.period_start = $1 order by p.first_name, pl.earned_on, pl.kind limit 500`,
        [periodStart],
      )
    ).rows.map(
      (r): PayLineRow => ({ id: r.id, walkerName: name(r.first_name, r.last_name), kind: r.kind, day: r.day, service: r.service, payCents: r.pay_cents, deductionCents: r.deduction_cents, shiftId: r.shift_id }),
    )
    const from = zonedToUtc(periodStart, '00:00', cfg.timezone)
    const to = zonedToUtc(addLocalDays(periodEnd, 1), '00:00', cfg.timezone)
    const margin = marginReport(await marginRows(c, from, new Date(to.getTime() - 1)), new Date(to.getTime() - 1), cfg)
    return { periodStart, periodEnd, batches, payouts, lines, margin }
  })
}

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@\t])/, "'$1")}"` : s
}
const dollars = (cents: number) => (cents / 100).toFixed(2)
const row = (text: (string | number)[], amounts: number[]) => [...text.map(csvCell), ...amounts.map(dollars)].join(',')

/** Accounting export for one pay week: one row per payout. Text cells are formula-guarded; amounts stay numbers. */
export async function payoutsCsv(adminId: string, periodStart: string): Promise<string> {
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(
        `select po.period_start::text as ps, po.period_end::text as pe, p.first_name, p.last_name, po.status::text as status, po.gross_cents,
                po.deduction_cents, po.carry_in_cents, po.carry_out_cents, po.net_cents, coalesce(po.stripe_transfer_id, '') as transfer,
                coalesce(to_char(po.paid_at at time zone 'America/New_York', 'YYYY-MM-DD'), '') as paid_on, coalesce(po.manual_reason, '') as manual
           from public.payouts po join public.profiles p on p.id = po.walker_id where po.period_start = $1 order by p.first_name, p.last_name`,
        [periodStart],
      )
    ).rows
    const out = ['Period start,Period end,Walker,Status,Paid on,Stripe transfer,Manual note,Earned (USD),Deductions (USD),Carried in (USD),Carried out (USD),Net (USD)']
    for (const r of rows) {
      out.push(row([r.ps, r.pe, name(r.first_name, r.last_name), r.status, r.paid_on, r.transfer, r.manual], [r.gross_cents, r.deduction_cents, r.carry_in_cents, r.carry_out_cents, r.net_cents]))
    }
    const sum = (k: string) => rows.reduce((t, r) => t + Number(r[k]), 0)
    out.push(row([periodStart, rows[0]?.pe ?? '', 'All walkers', '', '', '', ''], [sum('gross_cents'), sum('deduction_cents'), sum('carry_in_cents'), sum('carry_out_cents'), sum('net_cents')]))
    return out.join('\r\n') + '\r\n'
  })
}

export type YearRow = { walkerId: string; walkerName: string; payouts: number; paidCents: number; taxFormStatus: string }

/**
 * WP-6.8 year-end figures: what each walker was actually paid in the calendar year (paid payouts by the local
 * date they were sent). No tax ID numbers: Stripe holds them and produces the 1099 forms; we show only
 * whether the walker's tax details are on file with Stripe.
 */
export async function yearEndRows(adminId: string, year: number): Promise<YearRow[]> {
  return withUser(adminId, async (c) =>
    (
      await c.query(
        `select po.walker_id, p.first_name, p.last_name, count(*)::int as n, sum(po.net_cents)::int as paid,
                w.stripe_details_submitted, w.payouts_enabled
           from public.payouts po join public.profiles p on p.id = po.walker_id join public.walker_profiles w on w.user_id = po.walker_id
          where po.status = 'paid' and extract(year from po.paid_at at time zone 'America/New_York') = $1
          group by po.walker_id, p.first_name, p.last_name, w.stripe_details_submitted, w.payouts_enabled
          order by p.last_name, p.first_name`,
        [year],
      )
    ).rows.map((r) => ({
      walkerId: r.walker_id,
      walkerName: name(r.first_name, r.last_name),
      payouts: r.n,
      paidCents: r.paid,
      taxFormStatus: r.stripe_details_submitted ? 'Tax details on file with Stripe' : 'Tax details missing in Stripe',
    })),
  )
}

export async function yearEndCsv(adminId: string, year: number): Promise<string> {
  const rows = await yearEndRows(adminId, year)
  const out = ['Year,Walker,Paid payouts,Tax form status,Total paid (USD)']
  for (const r of rows) out.push(row([year, r.walkerName, r.payouts, r.taxFormStatus], [r.paidCents]))
  out.push(row([year, 'All walkers', rows.reduce((t, r) => t + r.payouts, 0), ''], [rows.reduce((t, r) => t + r.paidCents, 0)]))
  out.push(csvCell('Stripe produces and files the 1099 forms from the tax details walkers give it. This file is for checking totals.'))
  return out.join('\r\n') + '\r\n'
}

/** Today in Oakwood, for defaults on the page. */
export const todayLocal = (now: Date, tz: string) => localDate(now, tz)
