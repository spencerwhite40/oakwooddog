import 'server-only'
import { withUser, type Tx } from './db'

/**
 * WP-6.3 payout statements for walkers (W-09 list, W-10 style detail, CSV download). Read under the
 * walker's own session; RLS limits payouts and lines to their own rows. The lines of a statement always add
 * up to its net: walk pay, minus deductions, plus any shortfall carried in, plus any shortfall carried out.
 */

export type PayoutStatus = 'pending' | 'held' | 'paid' | 'failed' | 'carried'

export const PAYOUT_WORDS: Record<PayoutStatus, string> = {
  pending: 'Being prepared',
  held: 'Waiting on your payout account',
  paid: 'Paid',
  failed: 'Delayed, we are on it',
  carried: 'Nothing to send this week',
}

export type PayoutSummary = {
  id: string
  periodStart: string
  periodEnd: string
  grossCents: number
  deductionCents: number
  carryInCents: number
  carryOutCents: number
  netCents: number
  status: PayoutStatus
  paidAt: Date | null
  approvedAt: Date | null
}

export type StatementLine = { day: string; kind: 'shift' | 'cancellation_pay' | 'deduction' | 'carry_in' | 'carry_out'; label: string; service: string | null; amountCents: number; shiftId: string | null }

export type Statement = PayoutSummary & { lines: StatementLine[]; transferRef: string | null }

const summary = (r: Record<string, any>): PayoutSummary => ({
  id: r.id,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  grossCents: r.gross_cents,
  deductionCents: r.deduction_cents,
  carryInCents: r.carry_in_cents,
  carryOutCents: r.carry_out_cents,
  netCents: r.net_cents,
  status: r.status,
  paidAt: r.paid_at ? new Date(r.paid_at) : null,
  approvedAt: r.approved_at ? new Date(r.approved_at) : null,
})

const COLS = `id, period_start::text as period_start, period_end::text as period_end, gross_cents, deduction_cents, carry_in_cents,
  carry_out_cents, net_cents, status::text as status, paid_at, approved_at, stripe_transfer_id`

export async function listMyPayouts(uid: string, limit = 26): Promise<PayoutSummary[]> {
  return withUser(uid, async (c) =>
    (await c.query(`select ${COLS} from public.payouts where walker_id = $1 order by period_start desc limit $2`, [uid, limit])).rows.map(summary),
  )
}

const KIND_LABEL: Record<string, string> = { shift: 'Walk', cancellation_pay: 'Late cancel pay', deduction: 'Deduction' }
const REASON_LABEL: Record<string, string> = { late_cancel: 'Late release', no_show: 'Missed walk' }

export async function readStatement(c: Tx, uid: string, payoutId: string): Promise<Statement | null> {
  const p = (await c.query(`select ${COLS} from public.payouts where id = $1 and walker_id = $2`, [payoutId, uid])).rows[0]
  if (!p) return null
  const rows = (
    await c.query(
      `select pl.earned_on::text as day, pl.kind::text as kind, pl.pay_cents, pl.deduction_cents, pl.shift_id, sv.name as service,
              d.reason as deduction_reason
         from public.payout_lines pl
         left join public.shifts s on s.id = pl.shift_id
         left join public.services sv on sv.id = s.service_id
         left join lateral (select reason from public.deductions dd where dd.payout_id = pl.payout_id and dd.shift_id is not distinct from pl.shift_id limit 1) d on pl.kind = 'deduction'
        where pl.payout_id = $1
        order by pl.earned_on, pl.kind, pl.created_at`,
      [payoutId],
    )
  ).rows
  const lines: StatementLine[] = rows.map((r) => ({
    day: r.day,
    kind: r.kind,
    label: r.kind === 'deduction' ? (REASON_LABEL[r.deduction_reason] ?? 'Deduction') : (KIND_LABEL[r.kind] ?? r.kind),
    service: r.service,
    amountCents: r.kind === 'deduction' ? -r.deduction_cents : r.pay_cents,
    shiftId: r.shift_id,
  }))
  const s = summary(p)
  if (s.carryInCents) lines.push({ day: s.periodStart, kind: 'carry_in', label: 'Shortfall from an earlier week', service: null, amountCents: s.carryInCents, shiftId: null })
  if (s.carryOutCents) lines.push({ day: s.periodEnd, kind: 'carry_out', label: 'Shortfall carried to next week', service: null, amountCents: -s.carryOutCents, shiftId: null })
  const ref = p.stripe_transfer_id as string | null
  return { ...s, lines, transferRef: ref ? ref.slice(-8) : null }
}

export const loadStatement = (uid: string, payoutId: string) => withUser(uid, (c) => readStatement(c, uid, payoutId))

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@\t])/, "'$1")}"` : s
}
const dollars = (cents: number) => (cents / 100).toFixed(2)

/** The statement as CSV. The last row is the total, which equals the payout's net. */
export function statementCsv(st: Statement): string {
  const out = [['Date', 'Type', 'Service', 'Amount (USD)'].join(',')]
  // Text cells are guarded against formulas; the amount is our own number, so a minus sign stays a number.
  for (const l of st.lines) out.push([...[l.day, l.label, l.service ?? ''].map(csvCell), dollars(l.amountCents)].join(','))
  const total = st.lines.reduce((t, l) => t + l.amountCents, 0)
  out.push([...['', 'Total paid', `${st.periodStart} to ${st.periodEnd}`].map(csvCell), dollars(total)].join(','))
  return out.join('\r\n') + '\r\n'
}
