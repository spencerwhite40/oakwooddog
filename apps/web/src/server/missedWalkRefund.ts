import 'server-only'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { withService, withUser, type Tx } from '@/lib/db'
import { payments } from '@/lib/stripe'
import { ownerHousehold } from './payments'

/**
 * E9 step 4 for the credits the system grants on its own: a walker no-show and a walk nobody claimed are credited
 * in full, and the owner can move that credit back to the card instead. (Cancels and weather holds already offer
 * the choice on their own screens.) The card refund is capped by the credit the walk earned, what is still on the
 * card for its order, and the balance, so money never goes back twice. Writes run as the service role under the
 * household's credit lock, as at checkout; the ledger row is `refunded_to_card`.
 */

const REASONS = ['walker_no_show', 'unclaimed_cancel'] as const

export type MissedWalkCredit = { shiftId: string; reason: string; grantedCents: number; refundableCents: number; scheduledStart: string }

async function candidates(c: Tx, householdId: string, shiftId: string | null): Promise<MissedWalkCredit[]> {
  const rows = (
    await c.query(
      `select g.shift_id, g.reason, g.granted, s.scheduled_start, s.order_id,
              coalesce((select -sum(m.delta_cents) from public.credit_ledger m
                         where m.household_id = $1 and m.shift_id = g.shift_id and m.reason = 'refunded_to_card'), 0)::int as moved,
              o.card_cents, o.stripe_payment_intent_id,
              coalesce((select sum(r.amount_cents) from public.refunds r where r.order_id = o.id), 0)::int as refunded
         from (select shift_id, min(reason::text) as reason, sum(delta_cents)::int as granted from public.credit_ledger
                where household_id = $1 and reason::text = any($2) and shift_id is not null and delta_cents > 0
                  and ($3::uuid is null or shift_id = $3)
                group by shift_id) g
         join public.shifts s on s.id = g.shift_id
         left join public.orders o on o.id = s.order_id
        order by s.scheduled_start desc`,
      [householdId, REASONS, shiftId],
    )
  ).rows
  const balance = Number((await c.query(`select public.credit_balance($1) as b`, [householdId])).rows[0].b ?? 0)
  return rows.map((r) => {
    const onCard = r.stripe_payment_intent_id ? Math.max(0, Number(r.card_cents) - Number(r.refunded)) : 0
    const refundableCents = Math.max(0, Math.min(Number(r.granted) - Number(r.moved), onCard, balance))
    return { shiftId: r.shift_id, reason: r.reason, grantedCents: Number(r.granted), refundableCents, scheduledStart: new Date(r.scheduled_start).toISOString() }
  })
}

/** The missed-walk credits on this household that can still go back to the card. */
export async function loadMissedWalkCredits(s: Session): Promise<MissedWalkCredit[]> {
  return withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return []
    return (await candidates(c, h.id, null)).filter((x) => x.refundableCents > 0)
  })
}

const input = z.object({ shiftId: z.string().uuid() })

export type MissedWalkRefundResult = { ok: true; refundCents: number } | { ok: false; code: string; message: string }

export async function refundMissedWalkCredit(s: Session, raw: unknown): Promise<MissedWalkRefundResult> {
  const p = input.safeParse(raw)
  if (!p.success) return { ok: false, code: 'INVALID_INPUT', message: 'Reload and try again.' }
  // Read under the owner's session first, so only a walk in their own household qualifies.
  const own = await withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return null
    const sh = (await c.query(`select id, order_id from public.shifts where id = $1 and household_id = $2`, [p.data.shiftId, h.id])).rows[0]
    return sh ? { householdId: h.id as string, shiftId: sh.id as string, orderId: sh.order_id as string | null } : null
  })
  if (!own) return { ok: false, code: 'NOT_FOUND', message: 'We could not find that walk.' }

  return withService(async (c): Promise<MissedWalkRefundResult> => {
    await c.query(`select set_config('app.actor_role', 'owner', true)`)
    await c.query(`select pg_advisory_xact_lock(hashtextextended('credit:' || $1::text, 0))`, [own.householdId])
    const [x] = await candidates(c, own.householdId, own.shiftId)
    if (!x || !own.orderId) return { ok: false, code: 'NOT_FOUND', message: 'This walk has no credit to refund.' }
    const amount = x.refundableCents
    if (amount <= 0) return { ok: false, code: 'NOTHING_TO_REFUND', message: 'This credit was already used or refunded, or the walk was paid with credit.' }
    const pi = (await c.query(`select stripe_payment_intent_id from public.orders where id = $1 for update`, [own.orderId])).rows[0].stripe_payment_intent_id as string
    await c.query(
      `insert into public.credit_ledger (household_id, delta_cents, reason, shift_id, order_id, note, created_by) values ($1, $2, 'refunded_to_card', $3, $4, 'Missed walk refund', $5)`,
      [own.householdId, -amount, own.shiftId, own.orderId, s.userId],
    )
    // Inside the transaction: if Stripe refuses, the ledger row above is not kept. The key makes a retry safe.
    const refund = await payments().refund({ paymentIntentId: pi, amountCents: amount, idempotencyKey: `missed-refund:${own.shiftId}:${x.grantedCents}` })
    await c.query(
      `insert into public.refunds (order_id, amount_cents, reason, issued_by, stripe_refund_id) values ($1, $2, 'Missed walk', $3, $4)
       on conflict (stripe_refund_id) where stripe_refund_id is not null do nothing`,
      [own.orderId, amount, s.userId, refund.id],
    )
    await c.query(
      `update public.orders o set status = case when (select coalesce(sum(amount_cents), 0) from public.refunds where order_id = o.id) >= o.card_cents
         then 'refunded'::public.order_status else 'partially_refunded'::public.order_status end where o.id = $1 and o.status in ('paid', 'partially_refunded')`,
      [own.orderId],
    )
    return { ok: true, refundCents: amount }
  })
}
