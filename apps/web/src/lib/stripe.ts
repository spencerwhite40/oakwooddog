import 'server-only'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import Stripe from 'stripe'

/**
 * Payments adapter (WP-2.6, WP-2.9). Two implementations behind one interface:
 * - Stripe, through the official `stripe` package, when STRIPE_SECRET_KEY is set. Test keys only:
 *   a live key (sk_live_) is refused unless ALLOW_LIVE_STRIPE=1 (launch checklist).
 * - An in-memory fake when no key is set, so the app runs end to end and every test passes offline.
 *   Its test cards behave like Stripe's (see TEST_CARDS) and it signs webhook events the way Stripe does.
 *
 * Every charge uses a saved card off session (E7: customers, saved payment methods and one-time
 * PaymentIntents; no Subscriptions). Card checks such as 3D Secure happen when the card is saved.
 */

export type CardSummary = { id: string; brand: string; last4: string; expMonth: number; expYear: number; isDefault: boolean }

export type SetupStatus = 'succeeded' | 'requires_action' | 'requires_payment_method' | 'processing' | 'canceled'
export type SetupResult = { id: string; status: SetupStatus; paymentMethodId: string | null; customerId: string; error?: string }

export type ChargeInput = {
  customerId: string
  paymentMethodId: string
  amountCents: number
  /** One charge per key; we pass the order id plus the attempt number. */
  idempotencyKey: string
  description: string
  metadata: Record<string, string>
}
export type ChargeResult =
  | { ok: true; paymentIntentId: string; receiptUrl: string | null }
  | { ok: false; paymentIntentId: string | null; code: string; declineCode: string | null; message: string }

export type StripeEvent = { id: string; type: string; created: number; livemode: boolean; data: { object: Record<string, unknown> } }

export interface PaymentsGateway {
  readonly mode: 'stripe' | 'fake'
  createCustomer(input: { email: string | null; name: string | null; householdId: string }): Promise<{ id: string }>
  createSetupIntent(customerId: string): Promise<{ id: string; clientSecret: string }>
  retrieveSetupIntent(id: string): Promise<SetupResult>
  listCards(customerId: string): Promise<CardSummary[]>
  setDefaultCard(customerId: string, paymentMethodId: string): Promise<void>
  removeCard(customerId: string, paymentMethodId: string): Promise<void>
  charge(input: ChargeInput): Promise<ChargeResult>
  refund(input: { paymentIntentId: string; amountCents: number; idempotencyKey: string }): Promise<{ id: string }>
}

// ---------- configuration ----------

export function stripeKey(): string | undefined {
  return process.env.STRIPE_SECRET_KEY || undefined
}

/** Throws for a live key unless ALLOW_LIVE_STRIPE=1. Test mode is the only mode until launch. */
export function assertKeyAllowed(key: string | undefined = stripeKey()): void {
  if (!key) return
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) {
    if (process.env.ALLOW_LIVE_STRIPE !== '1') throw new Error('Live Stripe keys are refused. Set ALLOW_LIVE_STRIPE=1 only at launch.')
  } else if (!key.startsWith('sk_test_') && !key.startsWith('rk_test_')) {
    throw new Error('STRIPE_SECRET_KEY must be a Stripe test key (sk_test_...)')
  }
}

/** The browser key, when set. Without it the card form is the fake's test-card form. */
export function publishableKey(): string | null {
  const k = process.env.STRIPE_PUBLISHABLE_KEY || ''
  // Elements talks to real Stripe, so it only makes sense with a secret key; the fake uses the test-card form.
  if (!k || !stripeKey()) return null
  if (k.startsWith('pk_live_') && process.env.ALLOW_LIVE_STRIPE !== '1') return null
  return k
}

/** The webhook signing secret. The fake uses a fixed local secret so the route can be exercised offline. */
export const FAKE_WEBHOOK_SECRET = 'whsec_fake_local_only'
export function webhookSecret(): string | null {
  if (process.env.STRIPE_WEBHOOK_SECRET) return process.env.STRIPE_WEBHOOK_SECRET
  return stripeKey() ? null : FAKE_WEBHOOK_SECRET
}

let cached: { key: string | undefined; gw: PaymentsGateway } | undefined
export function payments(): PaymentsGateway {
  const key = stripeKey()
  if (cached && cached.key === key) return cached.gw
  assertKeyAllowed(key)
  const gw = key ? new StripeGateway(key) : fakeStripe()
  cached = { key, gw }
  return gw
}

// ---------- webhook signatures (Stripe's scheme: t=<unix>,v1=<hmac sha256 of "t.payload">) ----------

export const SIGNATURE_TOLERANCE_S = 300

export function signPayload(payload: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
  return `t=${timestamp},v1=${v1}`
}

/** Verifies a Stripe-Signature header and parses the event. Throws on any mismatch. */
export function constructEvent(payload: string, header: string | null, secret: string, nowS = Math.floor(Date.now() / 1000)): StripeEvent {
  if (!header) throw new Error('missing signature')
  const parts = header.split(',').map((p) => p.trim().split('='))
  const t = Number(parts.find(([k]) => k === 't')?.[1])
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '')
  if (!Number.isFinite(t) || sigs.length === 0) throw new Error('malformed signature')
  if (Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) throw new Error('signature too old')
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex'))
  const match = sigs.some((s) => {
    const got = Buffer.from(s)
    return got.length === want.length && timingSafeEqual(got, want)
  })
  if (!match) throw new Error('signature mismatch')
  const ev = JSON.parse(payload) as StripeEvent
  if (!ev || typeof ev.id !== 'string' || typeof ev.type !== 'string' || !ev.data?.object) throw new Error('not an event')
  return ev
}

// ---------- real Stripe ----------

class StripeGateway implements PaymentsGateway {
  readonly mode = 'stripe' as const
  private s: Stripe
  constructor(key: string) {
    this.s = new Stripe(key, { appInfo: { name: 'Oakwood Pet Care' }, maxNetworkRetries: 1 })
  }
  async createCustomer(input: { email: string | null; name: string | null; householdId: string }) {
    const c = await this.s.customers.create(
      { email: input.email ?? undefined, name: input.name ?? undefined, metadata: { household_id: input.householdId } },
      { idempotencyKey: `customer:${input.householdId}` },
    )
    return { id: c.id }
  }
  async createSetupIntent(customerId: string) {
    const si = await this.s.setupIntents.create({ customer: customerId, usage: 'off_session', allowed_payment_method_types: ['card'] })
    return { id: si.id, clientSecret: si.client_secret ?? '' }
  }
  async retrieveSetupIntent(id: string): Promise<SetupResult> {
    const si = await this.s.setupIntents.retrieve(id)
    return {
      id: si.id,
      status: si.status as SetupStatus,
      paymentMethodId: typeof si.payment_method === 'string' ? si.payment_method : (si.payment_method?.id ?? null),
      customerId: typeof si.customer === 'string' ? si.customer : (si.customer?.id ?? ''),
      error: si.last_setup_error?.message,
    }
  }
  async listCards(customerId: string): Promise<CardSummary[]> {
    const list = await this.s.paymentMethods.list({ customer: customerId, type: 'card' })
    const cust = await this.s.customers.retrieve(customerId)
    const def = 'deleted' in cust && cust.deleted ? null : (cust as Stripe.Customer).invoice_settings?.default_payment_method
    const defId = typeof def === 'string' ? def : (def?.id ?? null)
    return list.data.map((pm) => ({
      id: pm.id,
      brand: pm.card?.brand ?? 'card',
      last4: pm.card?.last4 ?? '',
      expMonth: pm.card?.exp_month ?? 0,
      expYear: pm.card?.exp_year ?? 0,
      isDefault: pm.id === defId,
    }))
  }
  async setDefaultCard(customerId: string, paymentMethodId: string) {
    await this.s.customers.update(customerId, { invoice_settings: { default_payment_method: paymentMethodId } })
  }
  async removeCard(_customerId: string, paymentMethodId: string) {
    await this.s.paymentMethods.detach(paymentMethodId)
  }
  async charge(input: ChargeInput): Promise<ChargeResult> {
    try {
      const pi = await this.s.paymentIntents.create(
        {
          amount: input.amountCents,
          currency: 'usd',
          customer: input.customerId,
          payment_method: input.paymentMethodId,
          off_session: true,
          confirm: true,
          description: input.description,
          metadata: input.metadata,
          expand: ['latest_charge'],
        },
        { idempotencyKey: input.idempotencyKey },
      )
      if (pi.status !== 'succeeded') {
        return { ok: false, paymentIntentId: pi.id, code: pi.status, declineCode: null, message: 'Your bank needs to confirm this card. Add the card again and try once more.' }
      }
      const ch = pi.latest_charge
      return { ok: true, paymentIntentId: pi.id, receiptUrl: typeof ch === 'object' && ch ? (ch.receipt_url ?? null) : null }
    } catch (e) {
      const se = e as { type?: string; code?: string; decline_code?: string; message?: string; raw?: { payment_intent?: { id?: string } } }
      if (se.type === 'StripeCardError' || se.code === 'authentication_required') {
        return { ok: false, paymentIntentId: se.raw?.payment_intent?.id ?? null, code: se.code ?? 'card_declined', declineCode: se.decline_code ?? null, message: se.message ?? 'Your card was declined.' }
      }
      throw e
    }
  }
  async refund(input: { paymentIntentId: string; amountCents: number; idempotencyKey: string }) {
    const r = await this.s.refunds.create({ payment_intent: input.paymentIntentId, amount: input.amountCents }, { idempotencyKey: input.idempotencyKey })
    return { id: r.id }
  }
}

// ---------- the fake ----------

type Behavior = 'ok' | 'setup_3ds' | 'setup_decline' | 'charge_decline' | 'always_auth'
type CardSpec = { brand: string; behavior: Behavior; declineCode?: string; message?: string }

/** Stripe's documented test cards, with the same outcomes. Any other number is refused by the fake. */
export const TEST_CARDS: Record<string, CardSpec> = {
  '4242424242424242': { brand: 'visa', behavior: 'ok' },
  '5555555555554444': { brand: 'mastercard', behavior: 'ok' },
  // Requires 3D Secure when saved; later off-session charges succeed.
  '4000002500003155': { brand: 'visa', behavior: 'setup_3ds' },
  // Requires authentication on every charge, so off-session charges fail.
  '4000002760003184': { brand: 'visa', behavior: 'always_auth' },
  '4000000000009995': { brand: 'visa', behavior: 'setup_decline', declineCode: 'insufficient_funds', message: 'Your card has insufficient funds.' },
  '4000000000000002': { brand: 'visa', behavior: 'setup_decline', declineCode: 'generic_decline', message: 'Your card was declined.' },
  // Saves fine, then every charge is declined.
  '4000000000000341': { brand: 'visa', behavior: 'charge_decline', declineCode: 'generic_decline', message: 'Your card was declined.' },
}

type FakeCard = { id: string; customer: string | null; last4: string; brand: string; expMonth: number; expYear: number; spec: CardSpec }
type FakeSetup = { id: string; customer: string; status: SetupStatus; pm: string | null; clientSecret: string; error?: string }
type FakePI = { id: string; amount: number; customer: string; pm: string; status: string; metadata: Record<string, string>; refunded: number; chargeId: string }

export class FakeStripe implements PaymentsGateway {
  readonly mode = 'fake' as const
  customers = new Map<string, { id: string; email: string | null; defaultPm: string | null }>()
  cards = new Map<string, FakeCard>()
  setups = new Map<string, FakeSetup>()
  intents = new Map<string, FakePI>()
  byIdempotency = new Map<string, ChargeResult>()
  /** Every event the fake would have sent, newest last. Tests post them to the webhook route. */
  events: StripeEvent[] = []

  private id(prefix: string) {
    return `${prefix}_fake_${randomBytes(9).toString('hex')}`
  }
  private emit(type: string, object: Record<string, unknown>) {
    const ev: StripeEvent = { id: this.id('evt'), type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object } }
    this.events.push(ev)
    return ev
  }
  private customer(id: string) {
    // The fake lives in memory; a customer id from an earlier server run comes back empty rather than failing.
    let c = this.customers.get(id)
    if (!c) {
      c = { id, email: null, defaultPm: null }
      this.customers.set(id, c)
    }
    return c
  }

  async createCustomer(input: { email: string | null; name: string | null; householdId: string }) {
    const id = this.id('cus')
    this.customers.set(id, { id, email: input.email, defaultPm: null })
    return { id }
  }
  async createSetupIntent(customerId: string) {
    this.customer(customerId)
    const id = this.id('seti')
    const clientSecret = `${id}_secret_${randomBytes(6).toString('hex')}`
    this.setups.set(id, { id, customer: customerId, status: 'requires_payment_method', pm: null, clientSecret })
    return { id, clientSecret }
  }
  async retrieveSetupIntent(id: string): Promise<SetupResult> {
    const si = this.setups.get(id)
    if (!si) throw new Error('No such setup intent')
    return { id: si.id, status: si.status, paymentMethodId: si.status === 'succeeded' ? si.pm : null, customerId: si.customer, error: si.error }
  }

  /** The fake's stand-in for Stripe Elements: confirm a SetupIntent with a test card number. */
  async confirmSetupWithTestCard(setupIntentId: string, card: { number: string; expMonth: number; expYear: number; cvc: string }): Promise<SetupResult> {
    const si = this.setups.get(setupIntentId)
    if (!si) throw new Error('No such setup intent')
    if (si.status === 'succeeded') return this.retrieveSetupIntent(si.id)
    const number = card.number.replace(/\D/g, '')
    const spec = TEST_CARDS[number]
    if (!spec) {
      si.status = 'requires_payment_method'
      si.error = 'Use a Stripe test card number. Real cards are not accepted here.'
      return this.retrieveSetupIntent(si.id)
    }
    const now = new Date()
    const expired = card.expYear < now.getUTCFullYear() || (card.expYear === now.getUTCFullYear() && card.expMonth < now.getUTCMonth() + 1)
    if (expired || card.expMonth < 1 || card.expMonth > 12) {
      si.status = 'requires_payment_method'
      si.error = 'Your card has expired.'
      return this.retrieveSetupIntent(si.id)
    }
    if (!/^\d{3,4}$/.test(card.cvc)) {
      si.status = 'requires_payment_method'
      si.error = "Your card's security code is incomplete."
      return this.retrieveSetupIntent(si.id)
    }
    const pm: FakeCard = { id: this.id('pm'), customer: null, last4: number.slice(-4), brand: spec.brand, expMonth: card.expMonth, expYear: card.expYear, spec }
    this.cards.set(pm.id, pm)
    si.pm = pm.id
    si.error = undefined
    if (spec.behavior === 'setup_decline') {
      si.status = 'requires_payment_method'
      si.error = spec.message
      this.emit('setup_intent.setup_failed', { id: si.id, object: 'setup_intent', customer: si.customer, status: si.status })
      return this.retrieveSetupIntent(si.id)
    }
    if (spec.behavior === 'setup_3ds' || spec.behavior === 'always_auth') {
      si.status = 'requires_action'
      return this.retrieveSetupIntent(si.id)
    }
    return this.finishSetup(si)
  }

  /** The 3D Secure challenge: approve or fail it, as the test page in Stripe's modal does. */
  async authenticateSetup(setupIntentId: string, approve: boolean): Promise<SetupResult> {
    const si = this.setups.get(setupIntentId)
    if (!si) throw new Error('No such setup intent')
    if (si.status !== 'requires_action') return this.retrieveSetupIntent(si.id)
    if (!approve) {
      si.status = 'requires_payment_method'
      si.error = 'We are unable to authenticate your payment method. Please choose a different payment method and try again.'
      return this.retrieveSetupIntent(si.id)
    }
    return this.finishSetup(si)
  }

  private finishSetup(si: FakeSetup): SetupResult {
    const pm = this.cards.get(si.pm!)!
    pm.customer = si.customer
    si.status = 'succeeded'
    this.emit('setup_intent.succeeded', { id: si.id, object: 'setup_intent', customer: si.customer, payment_method: pm.id, status: 'succeeded' })
    return { id: si.id, status: 'succeeded', paymentMethodId: pm.id, customerId: si.customer }
  }

  async listCards(customerId: string): Promise<CardSummary[]> {
    const c = this.customer(customerId)
    return [...this.cards.values()]
      .filter((p) => p.customer === customerId)
      .map((p) => ({ id: p.id, brand: p.brand, last4: p.last4, expMonth: p.expMonth, expYear: p.expYear, isDefault: p.id === c.defaultPm }))
  }
  async setDefaultCard(customerId: string, paymentMethodId: string) {
    const pm = this.cards.get(paymentMethodId)
    if (!pm || pm.customer !== customerId) throw new Error('No such payment method for this customer')
    this.customer(customerId).defaultPm = paymentMethodId
  }
  async removeCard(customerId: string, paymentMethodId: string) {
    const pm = this.cards.get(paymentMethodId)
    if (!pm || pm.customer !== customerId) throw new Error('No such payment method for this customer')
    pm.customer = null
    const c = this.customer(customerId)
    if (c.defaultPm === paymentMethodId) c.defaultPm = null
  }

  async charge(input: ChargeInput): Promise<ChargeResult> {
    const seen = this.byIdempotency.get(input.idempotencyKey)
    if (seen) return seen
    const pm = this.cards.get(input.paymentMethodId)
    if (!pm || pm.customer !== input.customerId) throw new Error('No such payment method for this customer')
    if (!Number.isInteger(input.amountCents) || input.amountCents < 50) throw new Error('Amount must be at least 50 cents')
    const pi: FakePI = { id: this.id('pi'), amount: input.amountCents, customer: input.customerId, pm: pm.id, status: 'processing', metadata: input.metadata, refunded: 0, chargeId: this.id('ch') }
    this.intents.set(pi.id, pi)
    let result: ChargeResult
    const piObject = () => ({ id: pi.id, object: 'payment_intent', amount: pi.amount, customer: pi.customer, status: pi.status, metadata: pi.metadata, latest_charge: pi.chargeId })
    if (pm.spec.behavior === 'charge_decline' || pm.spec.behavior === 'always_auth') {
      pi.status = 'requires_payment_method'
      const auth = pm.spec.behavior === 'always_auth'
      const message = auth ? 'Your card was declined. This transaction requires authentication.' : (pm.spec.message ?? 'Your card was declined.')
      result = { ok: false, paymentIntentId: pi.id, code: auth ? 'authentication_required' : 'card_declined', declineCode: auth ? 'authentication_required' : (pm.spec.declineCode ?? null), message }
      this.emit('payment_intent.payment_failed', { ...piObject(), last_payment_error: { code: result.code, decline_code: result.declineCode, message } })
    } else {
      pi.status = 'succeeded'
      result = { ok: true, paymentIntentId: pi.id, receiptUrl: `https://pay.stripe.com/receipts/fake/${pi.chargeId}` }
      this.emit('payment_intent.succeeded', piObject())
    }
    this.byIdempotency.set(input.idempotencyKey, result)
    return result
  }

  async refund(input: { paymentIntentId: string; amountCents: number; idempotencyKey: string }) {
    const pi = this.intents.get(input.paymentIntentId)
    if (!pi || pi.status !== 'succeeded') throw new Error('No succeeded payment to refund')
    if (pi.refunded + input.amountCents > pi.amount) throw new Error('Refund is more than the charge')
    pi.refunded += input.amountCents
    const id = this.id('re')
    this.emit('charge.refunded', {
      id: pi.chargeId,
      object: 'charge',
      payment_intent: pi.id,
      amount: pi.amount,
      amount_refunded: pi.refunded,
      refunds: { data: [{ id, amount: input.amountCents }] },
    })
    return { id }
  }

  /** A signed webhook request body and header for an event, as Stripe would send it. */
  signed(ev: StripeEvent, secret = webhookSecret() ?? FAKE_WEBHOOK_SECRET, timestamp?: number) {
    const body = JSON.stringify(ev)
    return { body, header: signPayload(body, secret, timestamp) }
  }

  reset() {
    this.customers.clear()
    this.cards.clear()
    this.setups.clear()
    this.intents.clear()
    this.byIdempotency.clear()
    this.events = []
  }
}

/** One fake per server process (kept on globalThis so dev reloads keep saved test cards). */
export function fakeStripe(): FakeStripe {
  const g = globalThis as { __opcFakeStripe?: FakeStripe }
  g.__opcFakeStripe ??= new FakeStripe()
  return g.__opcFakeStripe
}

/** The fake, when it is the active gateway; null with a real key. */
export function activeFake(): FakeStripe | null {
  const gw = payments()
  return gw instanceof FakeStripe ? gw : null
}

/** Card brand and last four in owner words: "Visa ending in 4242". */
export function cardLabel(c: Pick<CardSummary, 'brand' | 'last4'>): string {
  const brand = c.brand === 'amex' ? 'American Express' : c.brand.charAt(0).toUpperCase() + c.brand.slice(1)
  return `${brand} ending in ${c.last4}`
}
