import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, freeWalker, q, readyOwner, retireWalkers, saveCard, stripe } from './payments.fixtures'

const { addLocalDays, localDate } = await import('@opc/core')
const { POST } = await import('@/app/api/stripe/webhook/route')
const { bookOneOff } = await import('@/server/booking')
const { signPayload, FAKE_WEBHOOK_SECRET } = await import('@/lib/stripe')

const post = (body: string, signature: string | null) =>
  POST(new Request('http://x/api/stripe/webhook', { method: 'POST', body, headers: signature ? { 'stripe-signature': signature } : {} }))

let paidOrder: string
let intentId: string
afterAll(() => retireWalkers())
beforeAll(async () => {
  for (let i = 0; i < 3; i++) await freeWalker()
  const o = await readyOwner()
  await saveCard(o)
  const day = addLocalDays(localDate(new Date(), 'America/New_York'), 6)
  const r = await bookOneOff(o.session, { service: 'walk60', dogIds: o.dogs, start: (await at(day, '19:30')).toISOString() })
  if (!r.ok) throw new Error(r.message)
  paidOrder = r.orderId
  intentId = (await q(`select stripe_payment_intent_id from public.orders where id = $1`, [r.orderId]))[0].stripe_payment_intent_id
})

describe('Stripe webhook (WP-2.9)', () => {
  it('returns 400 for a bad, stale or missing signature and records nothing', async () => {
    const ev = stripe().events.find((e) => e.type === 'payment_intent.succeeded' && (e.data.object as { id: string }).id === intentId)!
    const { body } = stripe().signed(ev)
    expect((await post(body, null)).status).toBe(400)
    expect((await post(body, signPayload(body, 'whsec_wrong'))).status).toBe(400)
    expect((await post(body, signPayload(body, FAKE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600))).status).toBe(400)
    expect((await post(body.replace('"livemode":false', '"livemode":true'), signPayload(body, FAKE_WEBHOOK_SECRET))).status).toBe(400)
    expect((await q(`select count(*)::int n from public.webhook_events where id = $1`, [ev.id]))[0].n).toBe(0)
  })

  it('processes an event once; a replay does nothing', async () => {
    const ev = stripe().events.find((e) => e.type === 'payment_intent.succeeded' && (e.data.object as { id: string }).id === intentId)!
    const { body, header } = stripe().signed(ev)
    const first = await post(body, header)
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ duplicate: false, handled: 'already_paid' })
    const again = await post(body, stripe().signed(ev).header)
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ duplicate: true })
    const row = (await q(`select provider, type, processed_at, payload_digest from public.webhook_events where id = $1`, [ev.id]))[0]
    expect(row).toMatchObject({ provider: 'stripe', type: 'payment_intent.succeeded' })
    expect(row.processed_at).not.toBeNull()
    expect(row.payload_digest).toMatch(/^[0-9a-f]{64}$/)
  })

  it('records a refund once and marks the order refunded', async () => {
    await stripe().refund({ paymentIntentId: intentId, amountCents: 1000, idempotencyKey: 'r1' })
    const ev = stripe().events.at(-1)!
    expect(ev.type).toBe('charge.refunded')
    const { body, header } = stripe().signed(ev)
    expect(await (await post(body, header)).json()).toMatchObject({ handled: 'refunded' })
    expect((await q(`select status from public.orders where id = $1`, [paidOrder]))[0].status).toBe('partially_refunded')
    // The same refund in a different event (Stripe can send more than one) is not counted twice.
    const copy = { ...ev, id: `${ev.id}_copy` }
    const s2 = stripe().signed(copy)
    await post(s2.body, s2.header)
    const refunds = await q(`select amount_cents from public.refunds where order_id = $1`, [paidOrder])
    expect(refunds).toEqual([{ amount_cents: 1000 }])

    const order = (await q(`select card_cents from public.orders where id = $1`, [paidOrder]))[0]
    await stripe().refund({ paymentIntentId: intentId, amountCents: order.card_cents - 1000, idempotencyKey: 'r2' })
    const last = stripe().signed(stripe().events.at(-1)!)
    await post(last.body, last.header)
    expect((await q(`select status from public.orders where id = $1`, [paidOrder]))[0].status).toBe('refunded')
  })

  it('a payment with no order on file opens an admin review task', async () => {
    const ev = { id: 'evt_fake_orphan_1', type: 'payment_intent.succeeded', created: 0, livemode: false, data: { object: { id: 'pi_fake_unknown', metadata: {} } } }
    const { body, header } = stripe().signed(ev)
    expect(await (await post(body, header)).json()).toMatchObject({ handled: 'orphan' })
    expect((await q(`select count(*)::int n from public.admin_tasks where kind = 'payment_review' and note like '%pi_fake_unknown%'`))[0].n).toBe(1)
  })
})

describe('Stripe webhook on current API versions', () => {
  it('records a refund made in the Stripe dashboard when the charge carries no refunds list', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const day = addLocalDays(localDate(new Date(), 'America/New_York'), 8)
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs.slice(0, 1), start: (await at(day, '18:30')).toISOString() })
    if (!r.ok) throw new Error(r.message)
    const pi = (await q(`select stripe_payment_intent_id from public.orders where id = $1`, [r.orderId]))[0]
    await stripe().refund({ paymentIntentId: pi.stripe_payment_intent_id, amountCents: 500, idempotencyKey: 'dash1' })
    const ev = stripe().events.at(-1)!
    // Since API version 2022-11-15 Stripe leaves `refunds` off the charge object.
    const { refunds: _dropped, ...charge } = ev.data.object as Record<string, unknown>
    const bare = { ...ev, id: `${ev.id}_bare`, data: { object: charge } }
    const s = stripe().signed(bare)
    expect(await (await post(s.body, s.header)).json()).toMatchObject({ handled: 'refunded' })
    const again = stripe().signed({ ...bare, id: `${ev.id}_bare2` })
    await post(again.body, again.header)
    expect(await q(`select amount_cents from public.refunds where order_id = $1`, [r.orderId])).toEqual([{ amount_cents: 500 }])
    expect((await q(`select status from public.orders where id = $1`, [r.orderId]))[0].status).toBe('partially_refunded')
  })
})
