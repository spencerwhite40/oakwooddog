import 'server-only'
import { ErrorCode, err, ok, type Result } from '@opc/core'
import type { Session } from '@/lib/auth'
import { withService, withUser, type Tx } from '@/lib/db'
import { FakeStripe, fakePaymentsAllowed, payments, stripeKey, type CardSummary, type ChargeResult, type SetupResult, type StripeEvent } from '@/lib/stripe'

/**
 * WP-2.6 payment methods and the one charging routine every checkout uses (E7, E9 step 5).
 *
 * Cards live in Stripe; we keep only households.stripe_customer_id, created the first time a card is saved.
 * That column is server-set (protect_household_fields), so the writes below run under the service role.
 */

/** Stripe's smallest card charge in USD. */
export const STRIPE_MIN_CHARGE_CENTS = 50

export type OwnerHousehold = { id: string; customerId: string | null; email: string | null; name: string | null }

export async function ownerHousehold(c: Tx, ownerId: string): Promise<OwnerHousehold | null> {
  const r = (
    await c.query(
      `select h.id, h.stripe_customer_id, p.email, trim(concat_ws(' ', p.first_name, p.last_name)) as name
         from public.households h join public.profiles p on p.id = h.owner_id where h.owner_id = $1 limit 1`,
      [ownerId],
    )
  ).rows[0]
  return r ? { id: r.id, customerId: r.stripe_customer_id, email: r.email, name: r.name || null } : null
}

/** The household's Stripe customer, created on first use. The row lock stops two tabs creating two customers. */
export async function ensureCustomer(ownerId: string): Promise<Result<{ householdId: string; customerId: string }>> {
  // Service role: stripe_customer_id is a server-set household field.
  return withService(async (c) => {
    const h = (
      await c.query(
        `select h.id, h.stripe_customer_id, p.email, trim(concat_ws(' ', p.first_name, p.last_name)) as name
           from public.households h join public.profiles p on p.id = h.owner_id where h.owner_id = $1 for update of h`,
        [ownerId],
      )
    ).rows[0]
    if (!h) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
    if (h.stripe_customer_id) return ok({ householdId: h.id, customerId: h.stripe_customer_id as string })
    const cust = await payments().createCustomer({ email: h.email, name: h.name || null, householdId: h.id })
    await c.query(`update public.households set stripe_customer_id = $2 where id = $1`, [h.id, cust.id])
    return ok({ householdId: h.id, customerId: cust.id })
  })
}

export async function customerIdFor(ownerId: string): Promise<string | null> {
  return withUser(ownerId, async (c) => (await ownerHousehold(c, ownerId))?.customerId ?? null)
}

/** Saved cards with the default first. An owner with no customer yet has no cards. */
export async function listCards(ownerId: string): Promise<CardSummary[]> {
  if (!cardPaymentsOpen()) return []
  const customerId = await customerIdFor(ownerId)
  if (!customerId) return []
  const cards = await payments().listCards(customerId)
  return cards.sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
}

/** The card charges use: the default card, or the only card when none is marked default. */
export async function chargeableCard(customerId: string): Promise<CardSummary | null> {
  const cards = await payments().listCards(customerId)
  return cards.find((c) => c.isDefault) ?? (cards.length === 1 ? cards[0]! : null)
}

/** False only in production before Stripe keys are set: then card forms explain instead of failing. */
export function cardPaymentsOpen(): boolean {
  return Boolean(stripeKey()) || fakePaymentsAllowed()
}

export const CARDS_NOT_OPEN = 'Card payments are not switched on yet. There is nothing to do for now: we will let you know as soon as you can add a card.'

/** P-05 step one: a SetupIntent for the card form. */
export async function beginCardSetup(s: Session): Promise<Result<{ setupIntentId: string; clientSecret: string }>> {
  if (!cardPaymentsOpen()) return err(ErrorCode.PAYMENT_FAILED, CARDS_NOT_OPEN)
  try {
    const cust = await ensureCustomer(s.userId)
    if (!cust.ok) return cust
    const si = await payments().createSetupIntent(cust.data.customerId)
    return ok({ setupIntentId: si.id, clientSecret: si.clientSecret })
  } catch (e) {
    console.error('[payments] setup intent failed', (e as Error).message)
    return err(ErrorCode.PAYMENT_FAILED, 'We could not reach our card processor just now. Nothing was saved or charged. Try again in a minute.')
  }
}

export type CardSetupState =
  | { status: 'saved'; card: CardSummary }
  | { status: 'needs_authentication'; setupIntentId: string }
  | { status: 'failed'; message: string; setupIntentId: string }

async function afterSetup(s: Session, r: SetupResult, makeDefault: boolean): Promise<Result<CardSetupState>> {
  const customerId = await customerIdFor(s.userId)
  if (!customerId || r.customerId !== customerId) return err(ErrorCode.FORBIDDEN, 'This card setup is not yours.')
  if (r.status === 'requires_action') return ok({ status: 'needs_authentication', setupIntentId: r.id })
  if (r.status !== 'succeeded' || !r.paymentMethodId) {
    return ok({ status: 'failed', message: r.error ?? 'We could not save that card. Try another card.', setupIntentId: r.id })
  }
  const gw = payments()
  const cards = await gw.listCards(customerId)
  if (makeDefault || !cards.some((c) => c.isDefault)) await gw.setDefaultCard(customerId, r.paymentMethodId)
  const card = (await gw.listCards(customerId)).find((c) => c.id === r.paymentMethodId)
  if (!card) return err(ErrorCode.INTERNAL, 'The card was saved but could not be read back. Refresh the page.')
  return ok({ status: 'saved', card })
}

function fake(): FakeStripe | null {
  const gw = payments()
  return gw instanceof FakeStripe ? gw : null
}

/** The fake's card form (no publishable key): confirm the SetupIntent with a Stripe test card number. */
export async function confirmTestCard(
  s: Session,
  input: { setupIntentId: string; number: string; expMonth: number; expYear: number; cvc: string; makeDefault: boolean },
): Promise<Result<CardSetupState>> {
  const f = fake()
  if (!f) return err(ErrorCode.FORBIDDEN, 'Use the secure card form.')
  const mine = await f.retrieveSetupIntent(input.setupIntentId).catch(() => null)
  if (!mine || mine.customerId !== (await customerIdFor(s.userId))) return err(ErrorCode.FORBIDDEN, 'This card setup is not yours.')
  const r = await f.confirmSetupWithTestCard(input.setupIntentId, input)
  return afterSetup(s, r, input.makeDefault)
}

/** The fake's 3D Secure step: the owner approves or fails the bank check. */
export async function authenticateTestCard(s: Session, input: { setupIntentId: string; approve: boolean; makeDefault: boolean }): Promise<Result<CardSetupState>> {
  const f = fake()
  if (!f) return err(ErrorCode.FORBIDDEN, 'Use the secure card form.')
  const mine = await f.retrieveSetupIntent(input.setupIntentId).catch(() => null)
  if (!mine || mine.customerId !== (await customerIdFor(s.userId))) return err(ErrorCode.FORBIDDEN, 'This card setup is not yours.')
  return afterSetup(s, await f.authenticateSetup(input.setupIntentId, input.approve), input.makeDefault)
}

/** After Stripe Elements confirmed the SetupIntent in the browser (3D Secure included). */
export async function finishCardSetup(s: Session, input: { setupIntentId: string; makeDefault: boolean }): Promise<Result<CardSetupState>> {
  const r = await payments().retrieveSetupIntent(input.setupIntentId).catch(() => null)
  if (!r) return err(ErrorCode.NOT_FOUND, 'We could not find that card setup. Try again.')
  return afterSetup(s, r, input.makeDefault)
}

async function ownsCard(ownerId: string, paymentMethodId: string): Promise<string | null> {
  const customerId = await customerIdFor(ownerId)
  if (!customerId) return null
  return (await payments().listCards(customerId)).some((c) => c.id === paymentMethodId) ? customerId : null
}

export async function setDefaultCard(s: Session, paymentMethodId: string): Promise<Result<true>> {
  const customerId = await ownsCard(s.userId, paymentMethodId)
  if (!customerId) return err(ErrorCode.NOT_FOUND, 'That card is not on your account.')
  await payments().setDefaultCard(customerId, paymentMethodId)
  return ok(true)
}

/** A plan bills every week, so its last card cannot be removed until another card is added. */
export async function removeCard(s: Session, paymentMethodId: string): Promise<Result<true>> {
  const customerId = await ownsCard(s.userId, paymentMethodId)
  if (!customerId) return err(ErrorCode.NOT_FOUND, 'That card is not on your account.')
  const gw = payments()
  const cards = await gw.listCards(customerId)
  if (cards.length === 1) {
    const plan = await withUser(s.userId, async (c) =>
      (await c.query(`select 1 from public.plans where household_id = public.my_household_id() and status in ('active', 'paused', 'cancelling') limit 1`)).rowCount,
    )
    if (plan) return err(ErrorCode.ILLEGAL_TRANSITION, 'Your plan is charged to this card. Add another card before you remove it.')
  }
  await gw.removeCard(customerId, paymentMethodId)
  const left = await gw.listCards(customerId)
  if (left.length && !left.some((c) => c.isDefault)) await gw.setDefaultCard(customerId, left[0]!.id)
  return ok(true)
}

// ---------- charging (E9 step 5) ----------

export type PayOutcome =
  | { ok: true; appliedCents: number; cardCents: number; paymentIntentId: string | null; receiptUrl: string | null }
  | { ok: false; appliedCents: number; cardCents: number; paymentIntentId: string | null; code: string; message: string }

/**
 * Pays one order inside the caller's service transaction: applies credit under the household lock, charges
 * the card for the rest, and on a failed card charge writes a reversal row that restores the credit.
 * A charge covered in full by credit makes no card charge. The card part is never below Stripe's minimum:
 * if it would be, slightly less credit is applied.
 */
export async function payOrder(
  c: Tx,
  a: { orderId: string; householdId: string; amountCents: number; useCredit: boolean; customerId: string | null; description: string; attempt: number },
): Promise<PayOutcome> {
  await c.query(`select pg_advisory_xact_lock(hashtextextended('credit:' || $1::text, 0))`, [a.householdId])
  let applied = 0
  if (a.useCredit && a.amountCents > 0) {
    const bal = Number((await c.query(`select public.credit_balance($1) b`, [a.householdId])).rows[0].b)
    let target = Math.min(bal, a.amountCents)
    const rest = a.amountCents - target
    if (rest > 0 && rest < STRIPE_MIN_CHARGE_CENTS) target = Math.max(0, a.amountCents - STRIPE_MIN_CHARGE_CENTS)
    if (target > 0) applied = Number((await c.query(`select public.apply_credits($1, $2, $3) a`, [a.householdId, target, a.orderId])).rows[0].a)
  }
  const cardCents = a.amountCents - applied
  await c.query(`update public.orders set card_cents = $2 where id = $1`, [a.orderId, cardCents])
  if (cardCents === 0) return { ok: true, appliedCents: applied, cardCents: 0, paymentIntentId: null, receiptUrl: null }

  const fail = async (r: { code: string; message: string; paymentIntentId: string | null }): Promise<PayOutcome> => {
    if (applied > 0) {
      await c.query(`select public.grant_credit($1, $2, 'reversal', null, $3, 'Card charge failed', null)`, [a.householdId, applied, a.orderId])
      await c.query(`update public.orders set credit_applied_cents = credit_applied_cents - $2 where id = $1`, [a.orderId, applied])
    }
    return { ok: false, appliedCents: 0, cardCents, paymentIntentId: r.paymentIntentId, code: r.code, message: r.message }
  }
  if (!a.customerId) return fail({ code: 'no_card', message: 'Add a card to pay for this.', paymentIntentId: null })
  const card = await chargeableCard(a.customerId)
  if (!card) return fail({ code: 'no_card', message: 'Add a card to pay for this.', paymentIntentId: null })
  let res: ChargeResult
  try {
    res = await payments().charge({
      customerId: a.customerId,
      paymentMethodId: card.id,
      amountCents: cardCents,
      idempotencyKey: `order:${a.orderId}:${a.attempt}`,
      description: a.description,
      metadata: { order_id: a.orderId, household_id: a.householdId },
    })
  } catch (e) {
    console.error('[payments] charge error', (e as Error).message)
    return fail({ code: 'processing_error', message: 'We could not reach the card network. Nothing was charged. Try again in a minute.', paymentIntentId: null })
  }
  if (!res.ok) return fail(res)
  return { ok: true, appliedCents: applied, cardCents, paymentIntentId: res.paymentIntentId, receiptUrl: res.receiptUrl }
}

/** Marks an order paid with what payOrder returned. Only a pending or failed order moves, so it runs once. */
export async function markPaid(c: Tx, orderId: string, o: Extract<PayOutcome, { ok: true }>): Promise<boolean> {
  const r = await c.query(
    `update public.orders set status = 'paid', stripe_payment_intent_id = coalesce($2, stripe_payment_intent_id), receipt_url = $3,
            next_retry_at = null, failure_code = null, failure_message = null
      where id = $1 and status in ('pending', 'failed')`,
    [orderId, o.paymentIntentId, o.receiptUrl],
  )
  return r.rowCount === 1
}

/** Records a failed attempt. The caller decides on retries. */
export async function markFailed(c: Tx, orderId: string, o: Extract<PayOutcome, { ok: false }>, now: Date, nextRetryAt: Date | null): Promise<void> {
  await c.query(
    `update public.orders set status = 'failed', failure_count = failure_count + 1, last_failed_at = $2, next_retry_at = $3,
            failure_code = $4, failure_message = $5, stripe_payment_intent_id = coalesce($6, stripe_payment_intent_id)
      where id = $1`,
    [orderId, now, nextRetryAt, o.code, o.message, o.paymentIntentId],
  )
}

// ---------- webhooks (WP-2.9) ----------

export type WebhookOutcome = { duplicate: boolean; handled: string }

/**
 * Records the event, then runs it, in one service transaction. The insert is the once-only guard: a replay
 * (or a second delivery racing the first) hits the primary key and does nothing.
 */
export async function processStripeEvent(ev: StripeEvent, digest: string): Promise<WebhookOutcome> {
  // Service role: webhook_events has no client policies, and events touch any household's orders.
  return withService(async (c) => {
    const ins = await c.query(
      `insert into public.webhook_events (id, provider, type, payload_digest) values ($1, 'stripe', $2, $3) on conflict (id) do nothing returning id`,
      [ev.id, ev.type, digest],
    )
    if (ins.rowCount === 0) return { duplicate: true, handled: 'duplicate' }
    const handled = await handleEvent(c, ev)
    await c.query(`update public.webhook_events set processed_at = now() where id = $1`, [ev.id])
    return { duplicate: false, handled }
  })
}

type Obj = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : null)

async function orderForIntent(c: Tx, pi: Obj) {
  const id = str(pi.id)
  const meta = (pi.metadata ?? {}) as Obj
  // Checkout holds this household lock from the charge until it commits, so waiting on it here means an
  // event that arrives mid-checkout sees the committed order instead of missing it.
  const hh = str(meta.household_id)
  if (hh && /^[0-9a-f-]{36}$/i.test(hh)) await c.query(`select pg_advisory_xact_lock(hashtextextended('credit:' || $1::text, 0))`, [hh])
  return (
    await c.query(
      `select id, household_id, status, credit_applied_cents, card_cents from public.orders
        where stripe_payment_intent_id = $1 or id::text = $2 order by (stripe_payment_intent_id = $1) desc nulls last limit 1 for update`,
      [id, str(meta.order_id) ?? ''],
    )
  ).rows[0] as { id: string; household_id: string; status: string; credit_applied_cents: number; card_cents: number } | undefined
}

async function handleEvent(c: Tx, ev: StripeEvent): Promise<string> {
  const o = ev.data.object
  switch (ev.type) {
    case 'payment_intent.succeeded': {
      const order = await orderForIntent(c, o)
      if (!order) {
        // A charge with no order: the checkout transaction did not commit. Admin reviews and refunds by hand.
        await c.query(`insert into public.admin_tasks (kind, note) values ('payment_review', $1)`, [`Payment ${str(o.id)} succeeded with no order on file`])
        return 'orphan'
      }
      if (order.status === 'paid' || order.status === 'refunded' || order.status === 'partially_refunded') return 'already_paid'
      await c.query(`update public.orders set stripe_payment_intent_id = coalesce(stripe_payment_intent_id, $2) where id = $1`, [order.id, str(o.id)])
      await c.query(`insert into public.admin_tasks (kind, household_id, note) values ('payment_review', $1, $2)`, [
        order.household_id,
        `Order ${order.id} was ${order.status} here but Stripe reports the payment succeeded`,
      ])
      return 'review'
    }
    case 'payment_intent.payment_failed': {
      const order = await orderForIntent(c, o)
      if (!order || order.status !== 'pending') return 'no_change'
      const lastErr = (o.last_payment_error ?? {}) as Obj
      if (order.credit_applied_cents > 0) {
        await c.query(`select public.grant_credit($1, $2, 'reversal', null, $3, 'Card charge failed', null)`, [order.household_id, order.credit_applied_cents, order.id])
        await c.query(`update public.orders set credit_applied_cents = 0 where id = $1`, [order.id])
      }
      await c.query(
        `update public.orders set status = 'failed', failure_count = failure_count + 1, last_failed_at = now(), failure_code = $2, failure_message = $3,
                stripe_payment_intent_id = coalesce(stripe_payment_intent_id, $4) where id = $1`,
        [order.id, str(lastErr.code) ?? 'card_declined', str(lastErr.message) ?? 'Your card was declined.', str(o.id)],
      )
      return 'failed'
    }
    case 'charge.refunded': {
      const pi = str(o.payment_intent)
      const order = pi
        ? ((await c.query(`select id, card_cents from public.orders where stripe_payment_intent_id = $1 for update`, [pi])).rows[0] as { id: string; card_cents: number } | undefined)
        : undefined
      if (!order) return 'no_order'
      const refunds = (((o.refunds ?? {}) as Obj).data ?? []) as Obj[]
      for (const r of refunds) {
        await c.query(
          `insert into public.refunds (order_id, amount_cents, reason, stripe_refund_id) values ($1, $2, 'Refunded in Stripe', $3)
           on conflict (stripe_refund_id) where stripe_refund_id is not null do nothing`,
          [order.id, Number(r.amount), str(r.id)],
        )
      }
      const refunded = Number(o.amount_refunded ?? 0)
      // Stripe API versions from 2022-11-15 leave `refunds` off the charge. Then record what is missing as
      // one row, keyed to the charge and its refunded total so a retry of this event cannot add it twice.
      if (refunds.length === 0 && refunded > 0) {
        const have = Number((await c.query(`select coalesce(sum(amount_cents), 0)::int as n from public.refunds where order_id = $1`, [order.id])).rows[0]?.n ?? 0)
        if (refunded > have) {
          await c.query(
            `insert into public.refunds (order_id, amount_cents, reason, stripe_refund_id) values ($1, $2, 'Refunded in Stripe', $3)
             on conflict (stripe_refund_id) where stripe_refund_id is not null do nothing`,
            [order.id, refunded - have, `${str(o.id) ?? pi}:${refunded}`],
          )
        }
      }
      await c.query(`update public.orders set status = case when $2::int >= card_cents then 'refunded'::public.order_status else 'partially_refunded'::public.order_status end where id = $1`, [
        order.id,
        refunded,
      ])
      return 'refunded'
    }
    case 'setup_intent.succeeded': {
      const customerId = str(o.customer)
      const pm = str(o.payment_method)
      if (!customerId || !pm) return 'no_change'
      const known = (await c.query(`select 1 from public.households where stripe_customer_id = $1`, [customerId])).rowCount
      if (!known) return 'unknown_customer'
      const gw = payments()
      const cards = await gw.listCards(customerId)
      if (cards.some((x) => x.id === pm) && !cards.some((x) => x.isDefault)) await gw.setDefaultCard(customerId, pm)
      return 'card_saved'
    }
    case 'account.updated': {
      // WP-6.1: a walker's Connect account changed (onboarding finished, a requirement came due).
      const acct = str(o.id)
      if (!acct) return 'no_change'
      const due = ((((o.requirements ?? {}) as Obj).currently_due ?? []) as unknown[]).filter((x): x is string => typeof x === 'string')
      const r = await c.query(
        `update public.walker_profiles
            set stripe_details_submitted = $2, payouts_enabled = $3, stripe_requirements_due = $4::text[],
                payouts_enabled_at = case when $3 then coalesce(payouts_enabled_at, now()) else payouts_enabled_at end,
                connect_updated_at = now()
          where stripe_connect_id = $1`,
        [acct, o.details_submitted === true, o.payouts_enabled === true, due],
      )
      return r.rowCount ? 'account_updated' : 'unknown_account'
    }
    default:
      return 'ignored'
  }
}
