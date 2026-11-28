'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { formatCents } from '@opc/core'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser, type Tx } from '@/lib/db'
import { payments } from '@/lib/stripe'
import { dollarsToCents, fail, issuesToFields, type ActionResult } from './adminTypes'

/**
 * P-21 refund (D-07, F2 admin_issue_refund). The order row is locked by admin_refund_prepare for the whole
 * transaction, so two admins cannot refund the same money. A card refund goes through the payments adapter
 * first (Stripe in test mode, or the in-memory fake), then admin_record_refund stores it; a credit refund adds a
 * ledger row. Both are capped at what was paid less what already went back, and both are audited.
 */

const input = z.object({
  orderId: z.string().uuid('Reload and try again'),
  amount: z.string().trim().min(1, 'Enter an amount'),
  destination: z.enum(['card', 'credit'], { message: 'Pick card or credit' }),
  reason: z.string().trim().min(3, 'Say why, in a few words').max(500),
})

type Prep = { household_id: string; payment_intent_id: string | null; refundable_cents: number; card_refundable_cents: number }

const CREDIT_BACK = ['walker_no_show', 'unclaimed_cancel', 'weather_hold', 'outage', 'short_walk', 'owner_cancel_remainder']

/** Credit granted for this order's walks, less what the owner already moved back to the card. */
async function creditedForOrder(c: Tx, orderId: string): Promise<number> {
  const r = await c.query(
    `select coalesce(sum(case when l.reason::text = any($2) and l.delta_cents > 0 then l.delta_cents
                              when l.reason = 'refunded_to_card' then l.delta_cents else 0 end), 0)::int as n
       from public.credit_ledger l
      where l.order_id = $1 or l.shift_id in (select id from public.shifts where order_id = $1)`,
    [orderId, CREDIT_BACK],
  )
  return Math.max(0, Number(r.rows[0]?.n ?? 0))
}

export async function refundOrder(raw: unknown): Promise<ActionResult<{ status: string; refundedCents: number }>> {
  const s = await requireAdmin()
  const v = input.safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const cents = dollarsToCents(v.data.amount)
  if (cents == null || cents <= 0) return fail('Enter an amount like 12.50.', { amount: 'Enter an amount like 12.50' })
  const { orderId, destination, reason } = v.data
  const refundId = randomUUID()

  const out = await withUser(s.userId, async (c): Promise<ActionResult<{ status: string; refundedCents: number }>> => {
    const prep = await rpc<Prep>(c, 'admin_refund_prepare', [orderId])
    if (!prep.ok) return fail(prep.message)
    // Money the system already gave back as credit for this order's walks (a no-show, an unclaimed walk, a
    // weather hold, a cancel remainder) must not also go back to the card, or the owner is paid twice.
    const credited = await creditedForOrder(c, orderId)
    const cap = Math.max(0, (destination === 'card' ? prep.data.card_refundable_cents : prep.data.refundable_cents) - credited)
    if (cents > cap) {
      const msg =
        credited > 0
          ? `${formatCents(credited)} of this order was already given back as credit, so up to ${formatCents(cap)} more can be refunded. The owner can move that credit to their card from their credit page.`
          : destination === 'card'
          ? cap === 0
            ? 'Nothing on this order can go back to the card. Refund it as credit instead.'
            : `Up to ${formatCents(cap)} can go back to the card. Refund the rest as credit.`
          : `Up to ${formatCents(cap)} can be refunded on this order.`
      return fail(msg, { amount: msg })
    }
    let stripeRefundId: string | null = null
    if (destination === 'card') {
      try {
        const r = await payments().refund({ paymentIntentId: prep.data.payment_intent_id!, amountCents: cents, idempotencyKey: `refund:${refundId}` })
        stripeRefundId = r.id
      } catch (e) {
        console.error('[refund] card refund failed', (e as Error).message)
        return fail('The card refund did not go through. Nothing was changed. Try again, or refund it as credit.')
      }
    }
    const rec = await rpc<{ status: string; refunded_cents: number }>(c, 'admin_record_refund', [refundId, orderId, cents, destination, reason, stripeRefundId])
    if (!rec.ok) {
      // A card refund that Stripe made is still recorded by the charge.refunded webhook.
      if (stripeRefundId) console.error('[refund] Stripe refunded but the record failed', stripeRefundId, rec.code)
      return fail(rec.message, rec.code === 'REFUND_TOO_LARGE' ? { amount: rec.message } : undefined)
    }
    return { ok: true, data: { status: rec.data.status, refundedCents: rec.data.refunded_cents } }
  })
  if (out.ok) {
    revalidatePath(`/admin/orders/${orderId}`)
    revalidatePath('/admin/orders')
  }
  return out
}
