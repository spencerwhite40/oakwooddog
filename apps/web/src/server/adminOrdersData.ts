import 'server-only'
import { withUser } from '@/lib/db'
import { ORDER_STATUSES } from './adminRecordsTypes'

/** D-07 reads: orders with filters and one order in full. Runs as the admin under row-level security. */

export type OrderFilters = { q: string; walker: string; status: string; kind: string; from: string; to: string }

export type OrderRow = {
  id: string
  householdId: string
  ownerName: string
  email: string | null
  kind: string
  status: string
  description: string | null
  amountCents: number
  creditCents: number
  cardCents: number
  refundedCents: number
  createdAt: string
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const KINDS = new Set(['one_off', 'plan_week', 'fee'])

export function parseOrderFilters(sp: Record<string, string | string[] | undefined>): OrderFilters {
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 100) ?? ''
  }
  const status = one('status')
  const kind = one('kind')
  return {
    q: one('q'),
    walker: one('walker'),
    status: (ORDER_STATUSES as readonly string[]).includes(status) ? status : '',
    kind: KINDS.has(kind) ? kind : '',
    from: DATE.test(one('from')) ? one('from') : '',
    to: DATE.test(one('to')) ? one('to') : '',
  }
}

export async function searchOrders(adminId: string, f: OrderFilters): Promise<OrderRow[]> {
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(
        `select o.id, o.household_id, o.kind::text, o.status::text, o.description, o.amount_cents, o.credit_applied_cents, o.card_cents, o.created_at,
                coalesce((select sum(r.amount_cents) from public.refunds r where r.order_id = o.id), 0)::int as refunded,
                coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email, 'No name') as owner_name, p.email
           from public.orders o
           join public.households h on h.id = o.household_id
           join public.profiles p on p.id = h.owner_id
          where ($1 = '' or concat_ws(' ', p.first_name, p.last_name, p.email, o.id::text) ilike '%' || $1 || '%'
                 or exists (select 1 from public.dogs d where d.household_id = h.id and d.name ilike '%' || $1 || '%'))
            and ($2 = '' or exists (
                  select 1 from public.shifts s join public.profiles w on w.id = s.walker_id
                   where (s.order_id = o.id or s.id in (select l.shift_id from public.order_lines l where l.order_id = o.id))
                     and concat_ws(' ', w.first_name, w.last_name, w.email) ilike '%' || $2 || '%'))
            and ($3 = '' or o.status::text = $3)
            and ($4 = '' or o.kind::text = $4)
            and ($5 = '' or o.created_at >= ($5::date::timestamp at time zone 'America/New_York'))
            and ($6 = '' or o.created_at < (($6::date + 1)::timestamp at time zone 'America/New_York'))
          order by o.created_at desc
          limit 300`,
        [f.q, f.walker, f.status, f.kind, f.from, f.to],
      )
    ).rows
    return rows.map((r) => ({
      id: r.id,
      householdId: r.household_id,
      ownerName: r.owner_name,
      email: r.email,
      kind: r.kind,
      status: r.status,
      description: r.description,
      amountCents: r.amount_cents,
      creditCents: r.credit_applied_cents,
      cardCents: r.card_cents,
      refundedCents: r.refunded,
      createdAt: new Date(r.created_at).toISOString(),
    }))
  })
}

export type OrderDetail = OrderRow & {
  ownerId: string
  discountCents: number
  surchargeCents: number
  paymentIntentId: string | null
  receiptUrl: string | null
  failureMessage: string | null
  failureCount: number
  lines: { id: string; description: string; amountCents: number }[]
  refunds: { id: string; amountCents: number; reason: string; destination: 'card' | 'credit'; issuedBy: string | null; createdAt: string }[]
  shifts: { id: string; start: string; service: string; state: string; walkerName: string | null }[]
  refundableCents: number
  cardRefundableCents: number
}

export async function loadOrder(adminId: string, id: string): Promise<OrderDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  return withUser(adminId, async (c) => {
    const o = (
      await c.query(
        `select o.*, o.kind::text as kind_t, o.status::text as status_t, h.owner_id,
                coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email, 'No name') as owner_name, p.email
           from public.orders o join public.households h on h.id = o.household_id join public.profiles p on p.id = h.owner_id where o.id = $1`,
        [id],
      )
    ).rows[0]
    if (!o) return null
    const lines = (await c.query(`select id, description, amount_cents from public.order_lines where order_id = $1 order by created_at, id`, [id])).rows
    const refunds = (
      await c.query(
        `select r.id, r.amount_cents, r.reason, r.stripe_refund_id, r.destination, r.created_at,
                nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as issued_by
           from public.refunds r left join public.profiles p on p.id = r.issued_by where r.order_id = $1 order by r.created_at`,
        [id],
      )
    ).rows
    const shifts = (
      await c.query(
        `select s.id, s.scheduled_start, sv.name as service, s.state::text, nullif(trim(concat_ws(' ', w.first_name, w.last_name)), '') as walker
           from public.shifts s join public.services sv on sv.id = s.service_id left join public.profiles w on w.id = s.walker_id
          where s.order_id = $1 or s.id in (select l.shift_id from public.order_lines l where l.order_id = $1)
          order by s.scheduled_start`,
        [id],
      )
    ).rows
    const refunded = refunds.reduce((n, r) => n + r.amount_cents, 0)
    const cardRefunded = refunds.filter((r) => r.stripe_refund_id || r.destination === 'card').reduce((n, r) => n + r.amount_cents, 0)
    const paid = o.status_t === 'paid' || o.status_t === 'partially_refunded' ? o.card_cents + o.credit_applied_cents : 0
    const refundable = Math.max(paid - refunded, 0)
    return {
      id: o.id,
      householdId: o.household_id,
      ownerId: o.owner_id,
      ownerName: o.owner_name,
      email: o.email,
      kind: o.kind_t,
      status: o.status_t,
      description: o.description,
      amountCents: o.amount_cents,
      creditCents: o.credit_applied_cents,
      cardCents: o.card_cents,
      refundedCents: refunded,
      createdAt: new Date(o.created_at).toISOString(),
      discountCents: o.discount_cents,
      surchargeCents: o.surcharge_cents,
      paymentIntentId: o.stripe_payment_intent_id,
      receiptUrl: o.receipt_url && /^https:\/\//.test(o.receipt_url) ? o.receipt_url : null,
      failureMessage: o.failure_message,
      failureCount: o.failure_count,
      lines: lines.map((l) => ({ id: l.id, description: l.description, amountCents: l.amount_cents })),
      refunds: refunds.map((r) => ({
        id: r.id,
        amountCents: r.amount_cents,
        reason: r.reason,
        destination: r.stripe_refund_id || r.destination === 'card' ? 'card' : 'credit',
        issuedBy: r.issued_by,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      shifts: shifts.map((s) => ({ id: s.id, start: new Date(s.scheduled_start).toISOString(), service: s.service, state: s.state, walkerName: s.walker })),
      refundableCents: refundable,
      cardRefundableCents: o.stripe_payment_intent_id && paid ? Math.max(Math.min(o.card_cents - cardRefunded, refundable), 0) : 0,
    }
  })
}

/** Test-mode Stripe dashboard link for a payment. Live links arrive with the launch checklist. */
export const stripePaymentUrl = (pi: string) => `https://dashboard.stripe.com/test/payments/${encodeURIComponent(pi)}`
