import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The real Stripe gateway, against a stand-in for the `stripe` package. The rest of the suite runs on the
 * in-memory fake; this checks that once STRIPE_SECRET_KEY is set, the calls we send Stripe are the right ones
 * (off-session saved cards, idempotency keys, one-time PaymentIntents) and that its answers map back correctly.
 */
const calls = vi.hoisted(() => [] as { method: string; params: unknown; opts?: unknown }[])
const next = vi.hoisted(() => ({ piStatus: 'succeeded', piThrow: null as null | Record<string, unknown>, defaultPm: 'pm_2' as string | null }))

vi.mock('stripe', () => {
  const rec = (method: string, answer: (params: any) => unknown) => async (params: any, opts?: unknown) => {
    calls.push({ method, params, opts })
    return answer(params)
  }
  class FakeStripeSdk {
    constructor(
      public key: string,
      public config: unknown,
    ) {
      calls.push({ method: 'new', params: key, opts: config })
    }
    customers = {
      create: rec('customers.create', () => ({ id: 'cus_1' })),
      retrieve: rec('customers.retrieve', () => ({ id: 'cus_1', invoice_settings: { default_payment_method: next.defaultPm } })),
      update: rec('customers.update', () => ({ id: 'cus_1' })),
    }
    setupIntents = {
      create: rec('setupIntents.create', () => ({ id: 'seti_1', client_secret: 'seti_1_secret' })),
      retrieve: rec('setupIntents.retrieve', () => ({ id: 'seti_1', status: 'succeeded', payment_method: { id: 'pm_9' }, customer: 'cus_1', last_setup_error: null })),
    }
    paymentMethods = {
      list: rec('paymentMethods.list', () => ({
        data: [
          { id: 'pm_1', card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 } },
          { id: 'pm_2', card: { brand: 'mastercard', last4: '4444', exp_month: 1, exp_year: 2031 } },
        ],
      })),
      detach: rec('paymentMethods.detach', () => ({})),
    }
    paymentIntents = {
      create: rec('paymentIntents.create', () => {
        if (next.piThrow) throw next.piThrow
        return { id: 'pi_1', status: next.piStatus, latest_charge: { receipt_url: 'https://pay.stripe.com/receipts/r_1' } }
      }),
    }
    refunds = { create: rec('refunds.create', () => ({ id: 're_1' })) }
  }
  return { default: FakeStripeSdk }
})

const saved = { key: process.env.STRIPE_SECRET_KEY, pk: process.env.STRIPE_PUBLISHABLE_KEY, live: process.env.ALLOW_LIVE_STRIPE }
process.env.STRIPE_SECRET_KEY = 'sk_test_gateway'
const { payments, publishableKey } = await import('@/lib/stripe')

afterAll(() => {
  for (const [k, v] of [
    ['STRIPE_SECRET_KEY', saved.key],
    ['STRIPE_PUBLISHABLE_KEY', saved.pk],
    ['ALLOW_LIVE_STRIPE', saved.live],
  ] as const)
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
})

beforeEach(() => {
  calls.length = 0
  next.piStatus = 'succeeded'
  next.piThrow = null
  next.defaultPm = 'pm_2'
})

const last = (method: string) => calls.filter((c) => c.method === method).at(-1)!

describe('real Stripe gateway (keys set)', () => {
  it('switches from the fake to Stripe as soon as a test key is set', () => {
    const gw = payments()
    expect(gw.mode).toBe('stripe')
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_abc'
    expect(publishableKey()).toBe('pk_test_abc')
  })

  it('creates one customer per household, idempotently', async () => {
    await payments().createCustomer({ email: 'a@example.test', name: 'Avery Lane', householdId: 'hh_1' })
    const c = last('customers.create')
    expect(c.params).toEqual({ email: 'a@example.test', name: 'Avery Lane', metadata: { household_id: 'hh_1' } })
    expect(c.opts).toEqual({ idempotencyKey: 'customer:hh_1' })
  })

  it('saves cards for later off-session charges, cards only', async () => {
    const si = await payments().createSetupIntent('cus_1')
    expect(si).toEqual({ id: 'seti_1', clientSecret: 'seti_1_secret' })
    expect(last('setupIntents.create').params).toEqual({ customer: 'cus_1', usage: 'off_session', allowed_payment_method_types: ['card'] })
    const r = await payments().retrieveSetupIntent('seti_1')
    expect(r).toMatchObject({ status: 'succeeded', paymentMethodId: 'pm_9', customerId: 'cus_1' })
  })

  it('lists cards with the customer default marked', async () => {
    const cards = await payments().listCards('cus_1')
    expect(cards.map((c) => [c.id, c.last4, c.isDefault])).toEqual([
      ['pm_1', '4242', false],
      ['pm_2', '4444', true],
    ])
    await payments().setDefaultCard('cus_1', 'pm_1')
    expect(last('customers.update')).toMatchObject({ params: 'cus_1', opts: { invoice_settings: { default_payment_method: 'pm_1' } } })
  })

  it('charges a saved card off session, once per key, and returns the receipt', async () => {
    const r = await payments().charge({
      customerId: 'cus_1',
      paymentMethodId: 'pm_1',
      amountCents: 3000,
      idempotencyKey: 'order_1:1',
      description: '30-minute walk',
      metadata: { order_id: 'order_1' },
    })
    expect(r).toEqual({ ok: true, paymentIntentId: 'pi_1', receiptUrl: 'https://pay.stripe.com/receipts/r_1' })
    const c = last('paymentIntents.create')
    expect(c.params).toMatchObject({ amount: 3000, currency: 'usd', customer: 'cus_1', payment_method: 'pm_1', off_session: true, confirm: true })
    expect(c.opts).toEqual({ idempotencyKey: 'order_1:1' })
  })

  it('turns a declined card into a calm failure, not a crash', async () => {
    next.piThrow = { type: 'StripeCardError', code: 'card_declined', decline_code: 'insufficient_funds', message: 'Your card has insufficient funds.', raw: { payment_intent: { id: 'pi_9' } } }
    const r = await payments().charge({ customerId: 'cus_1', paymentMethodId: 'pm_1', amountCents: 3000, idempotencyKey: 'k', description: 'd', metadata: {} })
    expect(r).toEqual({ ok: false, paymentIntentId: 'pi_9', code: 'card_declined', declineCode: 'insufficient_funds', message: 'Your card has insufficient funds.' })
  })

  it('asks for the card again when the bank wants a check', async () => {
    next.piStatus = 'requires_action'
    const r = await payments().charge({ customerId: 'cus_1', paymentMethodId: 'pm_1', amountCents: 3000, idempotencyKey: 'k2', description: 'd', metadata: {} })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/Add the card again/)
  })

  it('still throws on outages, so the job retries instead of marking a charge failed', async () => {
    next.piThrow = { type: 'StripeConnectionError', message: 'network down' }
    await expect(payments().charge({ customerId: 'cus_1', paymentMethodId: 'pm_1', amountCents: 3000, idempotencyKey: 'k3', description: 'd', metadata: {} })).rejects.toMatchObject({ type: 'StripeConnectionError' })
  })

  it('refunds by PaymentIntent with an idempotency key', async () => {
    const r = await payments().refund({ paymentIntentId: 'pi_1', amountCents: 1500, idempotencyKey: 'refund:1' })
    expect(r).toEqual({ id: 're_1' })
    expect(last('refunds.create')).toMatchObject({ params: { payment_intent: 'pi_1', amount: 1500 }, opts: { idempotencyKey: 'refund:1' } })
  })

  it('refuses a live key until launch day', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_nope'
    delete process.env.ALLOW_LIVE_STRIPE
    expect(() => payments()).toThrow(/Live Stripe keys are refused/)
    process.env.STRIPE_SECRET_KEY = 'sk_test_gateway'
  })
})
