import { afterEach, describe, expect, it } from 'vitest'
import { sql } from '../../../../packages/db/test/helpers'

// Finding 8: the fake payments gateway and its webhook secret are public in this repository.
// In production they must never be used, or anyone could sign a "payment succeeded" event.

const { POST } = await import('@/app/api/stripe/webhook/route')
const { FAKE_WEBHOOK_SECRET, payments, signPayload, webhookSecret } = await import('@/lib/stripe')

const event = (id: string) =>
  JSON.stringify({ id, type: 'payment_intent.succeeded', created: Math.floor(Date.now() / 1000), livemode: false, data: { object: { id: 'pi_forged', object: 'payment_intent', metadata: {} } } })
const post = (body: string, signature: string | null) =>
  POST(new Request('http://x/api/stripe/webhook', { method: 'POST', body, headers: signature ? { 'stripe-signature': signature } : {} }))
const recorded = async (id: string) => (await sql(`select count(*)::int n from public.webhook_events where id = $1`, [id])).rows[0].n

const saved = { APP_ENV: process.env.APP_ENV, STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET }
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

describe('fake payments in production', () => {
  it('refuses a webhook signed with the public fake secret', async () => {
    process.env.APP_ENV = 'production'
    delete process.env.STRIPE_SECRET_KEY
    delete process.env.STRIPE_WEBHOOK_SECRET
    expect(webhookSecret()).toBeNull()
    const body = event('evt_forged_prod')
    const res = await post(body, signPayload(body, FAKE_WEBHOOK_SECRET))
    expect(res.status).toBe(503)
    expect(await recorded('evt_forged_prod')).toBe(0)
  })

  it('refuses to hand out the fake gateway', () => {
    process.env.APP_ENV = 'production'
    delete process.env.STRIPE_SECRET_KEY
    expect(() => payments()).toThrow(/required in production/)
  })

  it('still runs with no keys outside production', () => {
    process.env.APP_ENV = 'development'
    delete process.env.STRIPE_SECRET_KEY
    delete process.env.STRIPE_WEBHOOK_SECRET
    expect(webhookSecret()).toBe(FAKE_WEBHOOK_SECRET)
    expect(payments().mode).toBe('fake')
  })
})

describe('webhook signature (S-05)', () => {
  it('rejects a missing, wrong or tampered signature and records nothing', async () => {
    const body = event('evt_forged_dev')
    expect((await post(body, null)).status).toBe(400)
    expect((await post(body, 't=1,v1=00')).status).toBe(400)
    expect((await post(body, signPayload(body, 'whsec_guess'))).status).toBe(400)
    expect((await post(body.replace('pi_forged', 'pi_other'), signPayload(body, FAKE_WEBHOOK_SECRET))).status).toBe(400)
    expect(await recorded('evt_forged_dev')).toBe(0)
  })
})
