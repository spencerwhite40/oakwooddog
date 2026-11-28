import { beforeAll, describe, expect, it, vi } from 'vitest'

// D-07 orders and P-21 refunds: to the card through the payments adapter (the in-memory Stripe fake here), or
// to account credit; a reason is required; refunds are capped at what is left; every refund is audited.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.7.0.1' }),
}))
class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { db, withUser, rpc } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { fakeStripe } = await import('@/lib/stripe')
const { refundOrder } = await import('@/server/adminRefund')
const { loadOrder, parseOrderFilters, searchOrders } = await import('@/server/adminOrdersData')
const { POST: webhook } = await import('@/app/api/stripe/webhook/route')
const { seedAdmin } = await import('@opc/db')

const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows
const as = (uid: string | null) => {
  jar.clear()
  if (uid) jar.set(DEV_COOKIE, signDev(uid))
}
const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}

let adminId: string
let ownerId: string
let householdId: string
let customerId: string
let paymentMethodId: string

/** A paid order: `card` cents charged to a fake card, `credit` cents paid from account credit. */
async function paidOrder(card: number, credit = 0, description = 'Walk on Tuesday') {
  const id = (
    await q(
      `insert into public.orders (household_id, kind, amount_cents, credit_applied_cents, card_cents, status, description)
       values ($1, 'one_off', $2, $3, $4, 'pending', $5) returning id`,
      [householdId, card + credit, credit, card, description],
    )
  )[0].id as string
  let pi: string | null = null
  if (card > 0) {
    const r = await fakeStripe().charge({ customerId, paymentMethodId, amountCents: card, idempotencyKey: `order:${id}`, description, metadata: { order_id: id } })
    if (!r.ok) throw new Error(r.message)
    pi = r.paymentIntentId
  }
  await q(`update public.orders set status = 'paid', stripe_payment_intent_id = $2 where id = $1`, [id, pi])
  return { id, pi }
}
const balance = async () => Number((await q(`select public.credit_balance($1) b`, [householdId]))[0].b)

beforeAll(async () => {
  ownerId = (await q(`insert into auth.users (email, raw_user_meta_data) values ('refund-owner@example.test', '{"first_name":"Rae"}') returning id`))[0].id
  householdId = (await q(`select id from public.households where owner_id = $1`, [ownerId]))[0].id
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'refund-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
  const f = fakeStripe()
  customerId = (await f.createCustomer({ email: 'refund-owner@example.test', name: 'Rae', householdId })).id
  const si = await f.createSetupIntent(customerId)
  const set = await f.confirmSetupWithTestCard(si.id, { number: '4242424242424242', expMonth: 12, expYear: 2034, cvc: '123' })
  paymentMethodId = set.paymentMethodId!
})

describe('orders list and detail (D-07)', () => {
  it('filters by owner, status and date', async () => {
    const o = await paidOrder(2800, 0, 'Filter walk')
    const all = await searchOrders(adminId, parseOrderFilters({ q: 'refund-owner' }))
    expect(all.map((r) => r.id)).toContain(o.id)
    expect((await searchOrders(adminId, parseOrderFilters({ status: 'failed' }))).map((r) => r.id)).not.toContain(o.id)
    expect((await searchOrders(adminId, parseOrderFilters({ to: '2020-01-01' }))).map((r) => r.id)).not.toContain(o.id)
    // Bad filter values are dropped, not passed to SQL.
    expect(parseOrderFilters({ status: "paid'; drop table orders", from: 'yesterday' })).toMatchObject({ status: '', from: '' })
    const d = await loadOrder(adminId, o.id)
    expect(d).toMatchObject({ status: 'paid', paymentIntentId: o.pi, refundableCents: 2800, cardRefundableCents: 2800 })
  })

  it('the owner cannot read other admin views or refund', async () => {
    const o = await paidOrder(1500)
    as(ownerId)
    expect(await redirectOf(refundOrder({ orderId: o.id, amount: '5', destination: 'credit', reason: 'please' }))).toBe('/app')
    expect(await withUser(ownerId, (c) => rpc(c, 'admin_refund_prepare', [o.id]))).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await withUser(ownerId, (c) => rpc(c, 'admin_record_refund', [crypto.randomUUID(), o.id, 500, 'credit', 'please', null]))).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await balance()).toBe(0)
  })
})

describe('refunds (P-21)', () => {
  it('a reason is required', async () => {
    const o = await paidOrder(2000)
    as(adminId)
    expect(await refundOrder({ orderId: o.id, amount: '5', destination: 'card', reason: '' })).toMatchObject({ ok: false, fields: { reason: expect.any(String) } })
    expect(await refundOrder({ orderId: o.id, amount: 'abc', destination: 'card', reason: 'late walker' })).toMatchObject({ ok: false, fields: { amount: expect.any(String) } })
    expect(await q(`select 1 from public.refunds where order_id = $1`, [o.id])).toHaveLength(0)
  })

  it('refunds part to the card through the fake, records it, audits it, and the webhook does not double it', async () => {
    const o = await paidOrder(2800)
    as(adminId)
    const before = fakeStripe().events.length
    expect(await refundOrder({ orderId: o.id, amount: '10.00', destination: 'card', reason: 'walk was short' })).toEqual({ ok: true, data: { status: 'partially_refunded', refundedCents: 1000 } })
    const ev = fakeStripe().events.slice(before).find((e) => e.type === 'charge.refunded')!
    expect(ev).toBeDefined()
    const rows = await q(`select amount_cents, destination, reason, issued_by, stripe_refund_id from public.refunds where order_id = $1`, [o.id])
    expect(rows).toMatchObject([{ amount_cents: 1000, destination: 'card', reason: 'walk was short', issued_by: adminId, stripe_refund_id: expect.stringMatching(/^re_/) }])
    const [a] = await q(`select actor_id, before, after, reason from public.audit_log where action = 'refund' and entity = 'order' and entity_id = $1`, [o.id])
    expect(a).toMatchObject({ actor_id: adminId, reason: 'walk was short', before: { status: 'paid', refunded_cents: 0 }, after: { status: 'partially_refunded', amount_cents: 1000, destination: 'card' } })

    // Stripe then tells us about the same refund.
    const { body, header } = fakeStripe().signed(ev)
    const res = await webhook(new Request('http://x/api/stripe/webhook', { method: 'POST', body, headers: { 'stripe-signature': header } }))
    expect(res.status).toBe(200)
    expect(await q(`select 1 from public.refunds where order_id = $1`, [o.id])).toHaveLength(1)

    // The rest, then nothing more.
    expect(await refundOrder({ orderId: o.id, amount: '18', destination: 'card', reason: 'cancel the rest' })).toEqual({ ok: true, data: { status: 'refunded', refundedCents: 2800 } })
    expect(await refundOrder({ orderId: o.id, amount: '1', destination: 'credit', reason: 'one more' })).toMatchObject({ ok: false })
    expect((await loadOrder(adminId, o.id))!.refundableCents).toBe(0)
  })

  it('refunds to credit add a ledger row the owner can spend', async () => {
    const o = await paidOrder(2500)
    as(adminId)
    const start = await balance()
    expect(await refundOrder({ orderId: o.id, amount: '7.50', destination: 'credit', reason: 'goodwill for the rain' })).toMatchObject({ ok: true })
    expect(await balance()).toBe(start + 750)
    const [l] = await q(`select delta_cents, reason::text, created_by from public.credit_ledger where household_id = $1 order by created_at desc limit 1`, [householdId])
    expect(l).toMatchObject({ delta_cents: 750, reason: 'order_refund', created_by: adminId })
    expect(await q(`select destination, stripe_refund_id from public.refunds where order_id = $1`, [o.id])).toEqual([{ destination: 'credit', stripe_refund_id: null }])
  })

  it('caps the card part at what the card paid, and the whole at what was paid', async () => {
    const o = await paidOrder(1800, 1000)
    as(adminId)
    const card = await refundOrder({ orderId: o.id, amount: '20', destination: 'card', reason: 'too much' })
    expect(card).toMatchObject({ ok: false, fields: { amount: expect.stringContaining('$18') } })
    const all = await refundOrder({ orderId: o.id, amount: '30', destination: 'credit', reason: 'too much' })
    expect(all).toMatchObject({ ok: false, fields: { amount: expect.stringContaining('$28') } })
    // The SQL function holds the line on its own, too.
    expect(await withUser(adminId, (c) => rpc(c, 'admin_record_refund', [crypto.randomUUID(), o.id, 2801, 'credit', 'over', null]))).toMatchObject({ ok: false, code: 'REFUND_TOO_LARGE' })
    expect(await refundOrder({ orderId: o.id, amount: '28', destination: 'credit', reason: 'all as credit' })).toMatchObject({ ok: true, data: { status: 'refunded' } })
  })

  it('an order paid only with credit cannot go back to a card', async () => {
    const o = await paidOrder(0, 2000)
    as(adminId)
    expect(await refundOrder({ orderId: o.id, amount: '5', destination: 'card', reason: 'try card' })).toMatchObject({ ok: false, fields: { amount: expect.stringContaining('credit') } })
  })

  it('money already given back as credit for a missed walk cannot be refunded again', async () => {
    const o = await paidOrder(2800)
    // The walker did not come and the system credited the walk in full.
    await q(`insert into public.credit_ledger (household_id, delta_cents, reason, order_id, note) values ($1, 2800, 'walker_no_show', $2, 'missed walk')`, [householdId, o.id])
    as(adminId)
    const card = await refundOrder({ orderId: o.id, amount: '28', destination: 'card', reason: 'walker no-show' })
    expect(card).toMatchObject({ ok: false, fields: { amount: expect.stringContaining('already given back as credit') } })
    expect(await refundOrder({ orderId: o.id, amount: '1', destination: 'credit', reason: 'again' })).toMatchObject({ ok: false })
    expect(await q(`select 1 from public.refunds where order_id = $1`, [o.id])).toHaveLength(0)
  })

  it('an unpaid order cannot be refunded', async () => {
    const id = (await q(`insert into public.orders (household_id, kind, amount_cents, card_cents, status) values ($1, 'one_off', 2800, 2800, 'failed') returning id`, [householdId]))[0].id
    as(adminId)
    expect(await refundOrder({ orderId: id, amount: '5', destination: 'credit', reason: 'failed one' })).toMatchObject({ ok: false })
  })
})
