import 'server-only'
import type { Session } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { ownerHousehold } from './payments'

/**
 * WP-2.14 owner side of the credit ledger (O-13). The ledger is append-only (block_mutation trigger) and
 * written only by grant_credit and apply_credits; owners read their own rows under row-level security.
 */

const REASON_LABELS: Record<string, string> = {
  walker_no_show: 'Walker did not arrive',
  unclaimed_cancel: 'No walker was found',
  weather_hold: 'Weather hold',
  outage: 'Service outage',
  short_walk: 'Shorter walk',
  owner_cancel_remainder: 'Cancelled visit',
  reschedule_difference: 'Moved walk, lower price',
  goodwill: 'A thank you from us',
  admin_adjust: 'Adjustment',
  applied_to_order: 'Used on a payment',
  refunded_to_card: 'Refunded to your card',
  account_close_refund: 'Refunded when the account closed',
  reversal: 'Returned after a failed payment',
  order_refund: 'Refund of a payment',
}

export function creditReasonLabel(reason: string): string {
  return REASON_LABELS[reason] ?? 'Credit'
}

export type CreditEntry = { id: string; reason: string; label: string; deltaCents: number; createdAt: string; orderDescription: string | null; balanceAfterCents: number }

export type CreditPage = { balanceCents: number; entries: CreditEntry[] }

export async function loadCredit(s: Session): Promise<CreditPage> {
  return withUser(s.userId, async (c) => {
    const h = await ownerHousehold(c, s.userId)
    if (!h) return { balanceCents: 0, entries: [] }
    const rows = (
      await c.query(
        `select l.id, l.reason, l.delta_cents, l.created_at, o.description,
                sum(l.delta_cents) over (order by l.created_at, l.id)::int as running
           from public.credit_ledger l left join public.orders o on o.id = l.order_id
          where l.household_id = $1 order by l.created_at desc, l.id desc limit 100`,
        [h.id],
      )
    ).rows
    const bal = Number((await c.query(`select public.credit_balance($1) b`, [h.id])).rows[0].b)
    return {
      balanceCents: bal,
      entries: rows.map((r) => ({
        id: String(r.id),
        reason: r.reason,
        label: creditReasonLabel(r.reason),
        deltaCents: r.delta_cents,
        createdAt: new Date(r.created_at).toISOString(),
        orderDescription: r.description ?? null,
        balanceAfterCents: r.running,
      })),
    }
  })
}
