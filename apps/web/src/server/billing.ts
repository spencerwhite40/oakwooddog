import 'server-only'
import type { Config } from '@opc/config'
import {
  BOOKING_LEAD_HOURS,
  ErrorCode,
  addHours,
  addLocalDays,
  err,
  nextWeekDecision,
  ok,
  retryAfterFailure,
  type Result,
} from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, withUser, type Tx } from '@/lib/db'
import { cardLabel, type CardSummary } from '@/lib/stripe'
import { notifyPaymentFailed } from './booking'
import { listCards, markFailed, ownerHousehold } from './payments'
import { chargeWeekOrder, loadPlans, lockPlan, planVisits, quoteWeek, termsOf, weekDescription, type PlanRow, type PlanSummary } from './plans'

/**
 * E7 Sunday billing job (WP-2.8) and the owner billing page (WP-2.11).
 *
 * Every Sunday at 18:00 the job charges next week for each live plan and opens that week's shifts. A failed
 * charge is retried 24 and 48 hours after the first failure; after the third failure the plan pauses and
 * waits for the owner to update the card (P-29). The job is safe to run more often: each week is one order
 * (unique per plan and week), and a decision is made from the plan's own state each time.
 */

export type BillingRun = { plans: number; billed: number; failed: number; retried: number; paused: number; ended: number; skipped: number; errors: number }

type PlanCtx = { ownerId: string; customerId: string | null; place: Awaited<ReturnType<typeof placeOf>> }

async function placeOf(c: Tx, householdId: string) {
  const h = (await c.query(`select id, owner_id, stripe_customer_id, lat, lng, in_service_area, distance_miles_from_oakwood from public.households where id = $1`, [householdId])).rows[0]
  return {
    householdId: h.id as string,
    ownerId: h.owner_id as string,
    customerId: (h.stripe_customer_id as string | null) ?? null,
    home: h.lat == null || h.lng == null ? null : { lat: h.lat as number, lng: h.lng as number },
    inServiceArea: h.in_service_area as boolean,
    distanceMiles: h.distance_miles_from_oakwood == null ? 0 : Number(h.distance_miles_from_oakwood),
  }
}

async function ctxFor(c: Tx, p: PlanRow): Promise<PlanCtx> {
  const place = await placeOf(c, p.household_id)
  return { ownerId: place.ownerId, customerId: place.customerId, place }
}

const sundayOf = (monday: string) => addLocalDays(monday, 6)

async function advance(c: Tx, planId: string, sunday: string) {
  await c.query(`update public.plans set paid_through = greatest(paid_through, $2::date) where id = $1`, [planId, sunday])
}

async function pauseForPayment(c: Tx, p: PlanRow, ctx: PlanCtx, orderId: string) {
  await c.query(`update public.plans set status = 'paused', paused_reason = 'payment', paused_until = null where id = $1`, [p.id])
  await c.query(`select public.outbox($1, 'plan_paused', $2, now(), $3)`, [ctx.ownerId, { plan_id: p.id, reason: 'payment', order_id: orderId }, `plan_paused:${p.id}:${orderId}`])
  await c.query(`select public.outbox(null, 'plan_paused_admin', $1, now(), $2, 'admins')`, [{ plan_id: p.id, household_id: p.household_id, order_id: orderId }, `plan_paused_admin:${orderId}`])
  await c.query(`insert into public.admin_tasks (kind, household_id, note) values ('plan_paused', $1, $2)`, [p.household_id, `Plan paused after three failed payments (order ${orderId}).`])
}

type WeekOutcome = 'billed' | 'failed' | 'empty' | 'exists'

/** Bills one week of one plan: creates the order (once), charges it, and on success opens the shifts. */
async function billWeek(c: Tx, p: PlanRow, ctx: PlanCtx, monday: string, now: Date, cfg: Config): Promise<WeekOutcome> {
  const tz = cfg.timezone
  const visits = await planVisits(c, p.id)
  const items = await quoteWeek(c, ctx.place, visits, monday, sundayOf(monday), addHours(now, BOOKING_LEAD_HOURS), now, cfg, p.ends_at ? new Date(p.ends_at) : null)
  if (!items.ok) throw new Error(`plan ${p.id}: ${items.message}`)
  if (!items.data.length) return 'empty'
  const ins = await c.query(
    `insert into public.orders (household_id, plan_id, kind, period_start, amount_cents, status, description) values ($1, $2, 'plan_week', $3, 0, 'pending', $4)
     on conflict (plan_id, period_start) where kind = 'plan_week' do nothing returning id`,
    [p.household_id, p.id, monday, weekDescription(monday, sundayOf(monday), tz)],
  )
  if (!ins.rowCount) return 'exists'
  const orderId = ins.rows[0].id as string
  const r = await chargeWeekOrder(
    c,
    { orderId, ownerId: ctx.ownerId, place: ctx.place, customerId: ctx.customerId, items: items.data, description: weekDescription(monday, sundayOf(monday), tz), attempt: 1, useCredit: true },
    now,
    cfg,
  )
  if (r.kind === 'paid') {
    await advance(c, p.id, sundayOf(monday))
    return 'billed'
  }
  await markFailed(c, orderId, r.outcome, now, retryAfterFailure(1, now).retryAt)
  await notifyPaymentFailed(c, { ownerId: ctx.ownerId, householdId: p.household_id, orderId, amountCents: r.amountCents, message: r.outcome.message, attempt: 1 })
  return 'failed'
}

/** Runs the decisions for one plan until it has to wait. At most a few weeks are caught up in one run. */
async function processPlan(c: Tx, planId: string, now: Date, cfg: Config, run: BillingRun) {
  for (let step = 0; step < 6; step++) {
    const p = await lockPlan(c, planId)
    if (!p) return
    const d = nextWeekDecision(termsOf(p), now, cfg.timezone)
    if (d.action === 'wait' || d.action === 'none') return
    if (d.action === 'end') {
      await c.query(`update public.plans set status = 'ended' where id = $1`, [p.id])
      await c.query(`update public.plan_visits set active = false where plan_id = $1`, [p.id])
      run.ended++
      return
    }
    if (d.action === 'skip_paused') {
      await advance(c, p.id, sundayOf(d.monday))
      run.skipped++
      continue
    }
    if (d.action === 'resume_and_bill') {
      await c.query(`update public.plans set status = 'active', paused_reason = null, paused_until = null where id = $1`, [p.id])
    }
    const out = await billWeek(c, p, await ctxFor(c, p), d.monday, now, cfg)
    if (out === 'billed') run.billed++
    if (out === 'empty') {
      await advance(c, p.id, sundayOf(d.monday))
      continue
    }
    if (out === 'failed') run.failed++
    if (out !== 'billed') return
  }
}

export type RetryOutcome = { kind: 'paid' | 'failed' | 'paused' | 'nothing_left' | 'not_due'; message?: string }

/**
 * Charges a failed plan week again, for the visits still ahead. `auto` is the job's retry schedule;
 * an owner retry (P-29) keeps the schedule and, once it succeeds, lifts a payment pause.
 */
export async function retryOrder(c: Tx, orderId: string, now: Date, cfg: Config, auto: boolean): Promise<RetryOutcome> {
  const o = (await c.query(`select *, to_char(period_start, 'YYYY-MM-DD') monday from public.orders where id = $1 for update`, [orderId])).rows[0]
  if (!o || o.kind !== 'plan_week' || o.status !== 'failed' || !o.plan_id) return { kind: 'not_due' }
  if (auto && (!o.next_retry_at || new Date(o.next_retry_at) > now)) return { kind: 'not_due' }
  const p = (await lockPlan(c, o.plan_id))!
  const ctx = await ctxFor(c, p)
  const monday = o.monday as string
  const items = await quoteWeek(c, ctx.place, await planVisits(c, p.id), monday, sundayOf(monday), addHours(now, BOOKING_LEAD_HOURS), now, cfg, p.ends_at ? new Date(p.ends_at) : null)
  if (!items.ok) throw new Error(items.message)
  const liftPause = async () => {
    if (p.status === 'paused' && p.paused_reason === 'payment') {
      await c.query(`update public.plans set status = 'active', paused_reason = null where id = $1`, [p.id])
      await c.query(`update public.admin_tasks set status = 'done', resolved_at = now() where kind = 'plan_paused' and household_id = $1 and status = 'open'`, [p.household_id])
    }
  }
  if (!items.data.length) {
    // The week is over: nothing is owed for it. The order stays as the failed record with no retry.
    await c.query(`update public.orders set next_retry_at = null where id = $1`, [orderId])
    await advance(c, p.id, sundayOf(monday))
    if (!auto) await liftPause()
    return { kind: 'nothing_left' }
  }
  const attempt = o.failure_count + 1
  const r = await chargeWeekOrder(
    c,
    { orderId, ownerId: ctx.ownerId, place: ctx.place, customerId: ctx.customerId, items: items.data, description: o.description ?? weekDescription(monday, sundayOf(monday), cfg.timezone), attempt, useCredit: true },
    now,
    cfg,
  )
  if (r.kind === 'paid') {
    await advance(c, p.id, sundayOf(monday))
    await liftPause()
    return { kind: 'paid' }
  }
  // The first failure time: last_failed_at still holds it before this attempt is recorded.
  const first = attempt === 2 ? new Date(o.last_failed_at) : new Date(new Date(o.next_retry_at ?? now).getTime() - 48 * 3_600_000)
  const next = auto ? retryAfterFailure(attempt, first) : { retryAt: o.next_retry_at ? new Date(o.next_retry_at) : null, pause: false }
  await markFailed(c, orderId, r.outcome, now, next.retryAt)
  await notifyPaymentFailed(c, { ownerId: ctx.ownerId, householdId: p.household_id, orderId, amountCents: r.amountCents, message: r.outcome.message, attempt })
  if (next.pause && p.status !== 'paused') {
    await pauseForPayment(c, p, ctx, orderId)
    return { kind: 'paused', message: r.outcome.message }
  }
  return { kind: 'failed', message: r.outcome.message }
}

/** One pass of the job: every live plan, then every retry that is due. Each plan runs in its own transaction. */
export async function runBilling(now = new Date()): Promise<BillingRun> {
  const cfg = await getConfig()
  const run: BillingRun = { plans: 0, billed: 0, failed: 0, retried: 0, paused: 0, ended: 0, skipped: 0, errors: 0 }
  // Service role: the job is a trusted server step that bills every household (cron route, bearer secret).
  const ids = await withService(async (c) => (await c.query(`select id from public.plans where status in ('active', 'paused', 'cancelling') order by started_at`)).rows.map((r) => r.id as string))
  for (const id of ids) {
    run.plans++
    try {
      await withService((c) => processPlan(c, id, now, cfg, run))
    } catch (e) {
      run.errors++
      console.error('[billing] plan', id, (e as Error).message)
    }
  }
  const due = await withService(
    async (c) =>
      (await c.query(`select id from public.orders where kind = 'plan_week' and status = 'failed' and next_retry_at is not null and next_retry_at <= $1 order by next_retry_at`, [now])).rows.map(
        (r) => r.id as string,
      ),
  )
  for (const id of due) {
    try {
      const r = await withService((c) => retryOrder(c, id, now, cfg, true))
      if (r.kind !== 'not_due') run.retried++
      if (r.kind === 'paused') run.paused++
    } catch (e) {
      run.errors++
      console.error('[billing] retry', id, (e as Error).message)
    }
  }
  return run
}

// ---------- owner retry (P-29) ----------

const retryInput = z.object({ orderId: z.string().uuid() })

export async function retryMyPayment(s: Session, raw: unknown, now = new Date()): Promise<Result<RetryOutcome>> {
  const i = retryInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'We could not find that payment.')
  const cfg = await getConfig()
  // Service role: the retry writes orders, ledger rows and shifts. The order must belong to the session's household.
  return withService(async (c) => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    const h = await ownerHousehold(c, s.userId)
    const o = (await c.query(`select household_id, kind, status from public.orders where id = $1`, [i.data.orderId])).rows[0]
    if (!h || !o || o.household_id !== h.id) return err(ErrorCode.NOT_FOUND, 'We could not find that payment.')
    if (o.status !== 'failed' || o.kind !== 'plan_week') return err(ErrorCode.ILLEGAL_TRANSITION, 'This payment does not need a retry.')
    return ok(await retryOrder(c, i.data.orderId, now, cfg, false))
  })
}

// ---------- O-12 ----------

export type BillingOrder = {
  id: string
  planId: string | null
  kind: 'one_off' | 'plan_week' | 'fee'
  description: string
  createdAt: string
  status: 'pending' | 'paid' | 'failed' | 'refunded' | 'partially_refunded'
  amountCents: number
  creditCents: number
  cardCents: number
  refundedCents: number
  receiptUrl: string | null
  failureMessage: string | null
  nextRetryAt: string | null
  lines: { description: string; amountCents: number }[]
  refunds: { amountCents: number; reason: string; createdAt: string; toCard: boolean }[]
}

export type BillingPage = {
  cards: CardSummary[]
  cardLabels: Record<string, string>
  creditBalanceCents: number
  orders: BillingOrder[]
  /** P-29: plan weeks that failed and still need paying. */
  failed: BillingOrder[]
  plans: PlanSummary[]
  pausedForPayment: boolean
}

const STATUSES = new Set(['pending', 'paid', 'failed', 'refunded', 'partially_refunded'])

export async function loadBilling(s: Session, now = new Date()): Promise<BillingPage> {
  const cards = await listCards(s.userId)
  const plans = await loadPlans(s, now)
  const page = await withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return null
    const orders = (
      await c.query(
        `select o.*, coalesce((select sum(r.amount_cents) from public.refunds r where r.order_id = o.id), 0)::int refunded
           from public.orders o where o.household_id = $1 order by o.created_at desc limit 50`,
        [h.id],
      )
    ).rows
    const ids = orders.map((o) => o.id)
    const lines = ids.length ? (await c.query(`select order_id, description, amount_cents from public.order_lines where order_id = any($1) order by created_at, id`, [ids])).rows : []
    const refunds = ids.length ? (await c.query(`select order_id, amount_cents, reason, stripe_refund_id, created_at from public.refunds where order_id = any($1) order by created_at`, [ids])).rows : []
    const bal = Number((await c.query(`select public.credit_balance($1) b`, [h.id])).rows[0].b)
    const list: BillingOrder[] = orders.map((o) => ({
      id: o.id,
      planId: o.plan_id,
      kind: o.kind,
      description: o.description ?? (o.kind === 'fee' ? 'Fee' : 'Walk'),
      createdAt: new Date(o.created_at).toISOString(),
      status: STATUSES.has(o.status) ? o.status : 'pending',
      amountCents: o.amount_cents,
      creditCents: o.credit_applied_cents,
      cardCents: o.card_cents,
      refundedCents: o.refunded,
      receiptUrl: o.receipt_url && /^https:\/\//.test(o.receipt_url) ? o.receipt_url : null,
      failureMessage: o.failure_message,
      nextRetryAt: o.next_retry_at ? new Date(o.next_retry_at).toISOString() : null,
      lines: lines.filter((l) => l.order_id === o.id).map((l) => ({ description: l.description, amountCents: l.amount_cents })),
      refunds: refunds
        .filter((r) => r.order_id === o.id)
        .map((r) => ({ amountCents: r.amount_cents, reason: r.reason, createdAt: new Date(r.created_at).toISOString(), toCard: !!r.stripe_refund_id })),
    }))
    return { orders: list, bal }
  })
  const orders = page?.orders ?? []
  const failed = orders.filter(
    (o) => o.kind === 'plan_week' && o.status === 'failed' && (o.nextRetryAt !== null || plans.some((p) => p.id === o.planId && p.status === 'paused' && p.pausedReason === 'payment')),
  )
  return {
    cards,
    cardLabels: Object.fromEntries(cards.map((c) => [c.id, cardLabel(c)])),
    creditBalanceCents: page?.bal ?? 0,
    orders,
    failed,
    plans,
    pausedForPayment: plans.some((p) => p.status === 'paused' && p.pausedReason === 'payment'),
  }
}
