import { describe, expect, it } from 'vitest'
import { q, readyOwner, saveCard, stripe } from './payments.fixtures'

const stripeLib = await import('@/lib/stripe')
const { assertKeyAllowed, constructEvent, signPayload, payments, publishableKey, FakeStripe } = stripeLib
const { beginCardSetup, confirmTestCard, authenticateTestCard, listCards, removeCard, setDefaultCard } = await import('@/server/payments')

const card = { expMonth: 12, expYear: 2034, cvc: '123', makeDefault: true }

describe('Stripe adapter', () => {
  it('runs on the fake without a key and refuses live keys', () => {
    expect(payments()).toBeInstanceOf(FakeStripe)
    expect(() => assertKeyAllowed('sk_live_abc')).toThrow(/Live Stripe keys are refused/)
    expect(() => assertKeyAllowed('rk_live_abc')).toThrow(/Live Stripe keys are refused/)
    expect(() => assertKeyAllowed('not_a_key')).toThrow(/test key/)
    expect(() => assertKeyAllowed('sk_test_abc')).not.toThrow()
    process.env.ALLOW_LIVE_STRIPE = '1'
    try {
      expect(() => assertKeyAllowed('sk_live_abc')).not.toThrow()
    } finally {
      delete process.env.ALLOW_LIVE_STRIPE
    }
  })

  it('uses the test-card form unless both Stripe keys are set', () => {
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_x'
    try {
      expect(publishableKey()).toBeNull()
    } finally {
      delete process.env.STRIPE_PUBLISHABLE_KEY
    }
  })

  it('verifies webhook signatures like Stripe does', () => {
    const body = '{"id":"evt_1","type":"x","data":{"object":{}}}'
    const now = 1_800_000_000
    expect(constructEvent(body, signPayload(body, 'whsec_a', now), 'whsec_a', now).id).toBe('evt_1')
    expect(() => constructEvent(body, signPayload(body, 'whsec_b', now), 'whsec_a', now)).toThrow(/mismatch/)
    expect(() => constructEvent(body, signPayload(body, 'whsec_a', now - 301), 'whsec_a', now)).toThrow(/too old/)
    expect(() => constructEvent(body, null, 'whsec_a', now)).toThrow(/missing/)
    expect(() => constructEvent(body, 'garbage', 'whsec_a', now)).toThrow(/malformed/)
  })
})

describe('payment methods (WP-2.6, P-05)', () => {
  it('creates the Stripe customer the first time a card is saved, and only once', async () => {
    const o = await readyOwner()
    expect((await q(`select stripe_customer_id from public.households where id = $1`, [o.household]))[0].stripe_customer_id).toBeNull()
    expect(await listCards(o.id)).toEqual([])
    const saved = await saveCard(o)
    expect(saved).toMatchObject({ status: 'saved', card: { brand: 'visa', last4: '4242', isDefault: true } })
    const cus = (await q(`select stripe_customer_id from public.households where id = $1`, [o.household]))[0].stripe_customer_id
    expect(cus).toMatch(/^cus_fake_/)
    await saveCard(o, '5555555555554444')
    expect((await q(`select stripe_customer_id from public.households where id = $1`, [o.household]))[0].stripe_customer_id).toBe(cus)
    const cards = await listCards(o.id)
    expect(cards.map((c) => [c.last4, c.isDefault])).toEqual([
      ['4444', true],
      ['4242', false],
    ])
  })

  it('asks for 3D Secure on 4000002500003155 and saves the card once approved', async () => {
    const o = await readyOwner()
    const si = await beginCardSetup(o.session)
    if (!si.ok) throw new Error(si.message)
    const r = await confirmTestCard(o.session, { setupIntentId: si.data.setupIntentId, number: '4000002500003155', ...card })
    expect(r).toMatchObject({ ok: true, data: { status: 'needs_authentication' } })
    const failed = await authenticateTestCard(o.session, { setupIntentId: si.data.setupIntentId, approve: false, makeDefault: true })
    expect(failed).toMatchObject({ ok: true, data: { status: 'failed' } })

    const si2 = await beginCardSetup(o.session)
    if (!si2.ok) throw new Error(si2.message)
    await confirmTestCard(o.session, { setupIntentId: si2.data.setupIntentId, number: '4000002500003155', ...card })
    const ok = await authenticateTestCard(o.session, { setupIntentId: si2.data.setupIntentId, approve: true, makeDefault: true })
    expect(ok).toMatchObject({ ok: true, data: { status: 'saved', card: { last4: '3155' } } })
  })

  it('declines 4000000000009995 with Stripe’s message and refuses real card numbers', async () => {
    const o = await readyOwner()
    const si = await beginCardSetup(o.session)
    if (!si.ok) throw new Error(si.message)
    const r = await confirmTestCard(o.session, { setupIntentId: si.data.setupIntentId, number: '4000000000009995', ...card })
    expect(r).toMatchObject({ ok: true, data: { status: 'failed', message: 'Your card has insufficient funds.' } })
    const real = await confirmTestCard(o.session, { setupIntentId: si.data.setupIntentId, number: '4111111111111112', ...card })
    expect(real.ok && real.data.status === 'failed' && real.data.message).toMatch(/test card/)
    expect(await listCards(o.id)).toEqual([])
  })

  it('will not confirm another owner’s card setup', async () => {
    const a = await readyOwner()
    const b = await readyOwner()
    const si = await beginCardSetup(a.session)
    if (!si.ok) throw new Error(si.message)
    await beginCardSetup(b.session)
    const r = await confirmTestCard(b.session, { setupIntentId: si.data.setupIntentId, number: '4242424242424242', ...card })
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('keeps the last card while a plan is live, and moves the default when one is removed', async () => {
    const o = await readyOwner()
    const first = await saveCard(o)
    await q(`insert into public.plans (household_id, status, min_end_at) values ($1, 'active', now() + interval '28 days')`, [o.household])
    if (first.status !== 'saved') throw new Error('not saved')
    expect(await removeCard(o.session, first.card.id)).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
    const second = await saveCard(o, '5555555555554444')
    if (second.status !== 'saved') throw new Error('not saved')
    expect(await removeCard(o.session, second.card.id)).toEqual({ ok: true, data: true })
    expect((await listCards(o.id)).map((c) => [c.last4, c.isDefault])).toEqual([['4242', true]])
    const stranger = await readyOwner()
    expect(await setDefaultCard(stranger.session, first.card.id)).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })

  it('charges are idempotent by key on the fake', async () => {
    const o = await readyOwner()
    const saved = await saveCard(o)
    if (saved.status !== 'saved') throw new Error('not saved')
    const cus = (await q(`select stripe_customer_id from public.households where id = $1`, [o.household]))[0].stripe_customer_id
    const before = stripe().intents.size
    const input = { customerId: cus, paymentMethodId: saved.card.id, amountCents: 2800, idempotencyKey: `k-${o.id}`, description: 'x', metadata: {} }
    const a = await payments().charge(input)
    const b = await payments().charge(input)
    expect(a).toEqual(b)
    expect(stripe().intents.size).toBe(before + 1)
  })
})
