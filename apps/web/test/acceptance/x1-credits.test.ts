import { beforeAll, describe, expect, it } from 'vitest'
import { at, balance, claimAs, dayFromToday, fd, newWalker, one, q, readyOwner, redirectOf, saveCard, signIn, stripe } from './fixtures'

// Scenario: credits (E9). A walker no-show and a walk nobody claimed are credited in full; the owner can take
// that credit back to the card (once, never more than is left), or keep it, and it applies on its own to the
// next weekly bill, so a week fully covered by credit charges the card nothing. The ledger is append-only.

const { addLocalDays, weekdayOf, weekEndSunday } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { bookOneOff } = await import('@/server/booking')
const { startPlan } = await import('@/server/plans')
const { runBilling } = await import('@/server/billing')
const { runNoShowJob, runUnclaimedJob } = await import('@/lib/walkerJobs')
const { loadMissedWalkCredits, refundMissedWalkCredit } = await import('@/server/missedWalkRefund')
const { refundMissedWalkAction } = await import('@/server/missedWalkRefundActions')
const { processStripeEvent } = await import('@/server/payments')

beforeAll(async () => {
  await q(`delete from public.holidays`)
  for (let i = 0; i < 4; i++) await newWalker()
})

const ledger = (household: string) => q(`select reason::text, delta_cents, shift_id from public.credit_ledger where household_id = $1 order by created_at, id`, [household])

describe('credits', () => {
  it('credits a walker no-show in full and refunds it to the card once', async () => {
    const price = (await getConfig()).prices.walk30.oneOff
    const o = await readyOwner()
    await saveCard(o)
    const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: at(dayFromToday(9), '10:00').toISOString(), useCredit: false })
    if (!b.ok) throw new Error(b.message)
    expect(b.chargedCents).toBe(price)
    const w = await newWalker()
    expect(await claimAs(w, b.shiftId)).toMatchObject({ ok: true })
    await q(`update public.shifts set scheduled_start = now() - interval '16 minutes' where id = $1`, [b.shiftId])
    await runNoShowJob()
    expect(await balance(o.household)).toBe(price)
    expect(await ledger(o.household)).toEqual([{ reason: 'walker_no_show', delta_cents: price, shift_id: b.shiftId }])

    // The credit page offers the refund; the owner takes it from the button.
    expect(await loadMissedWalkCredits(o.session)).toEqual([expect.objectContaining({ shiftId: b.shiftId, reason: 'walker_no_show', grantedCents: price, refundableCents: price })])
    signIn(o.id)
    expect(await redirectOf(refundMissedWalkAction(fd({ shiftId: b.shiftId })))).toBe('/app/credit?refund=done')
    const order = await one(`select id, status, stripe_payment_intent_id pi from public.orders where id = (select order_id from public.shifts where id = $1)`, [b.shiftId])
    expect(stripe().intents.get(order.pi)).toMatchObject({ amount: price, refunded: price })
    expect(order.status).toBe('refunded')
    expect(await balance(o.household)).toBe(0)
    expect((await ledger(o.household)).at(-1)).toEqual({ reason: 'refunded_to_card', delta_cents: -price, shift_id: b.shiftId })
    const refunds = await q(`select amount_cents, stripe_refund_id from public.refunds where order_id = $1`, [order.id])
    expect(refunds).toEqual([{ amount_cents: price, stripe_refund_id: expect.stringMatching(/^re_/) }])

    // Stripe's own charge.refunded event for that refund records nothing more.
    const ev = [...stripe().events].reverse().find((e) => e.type === 'charge.refunded' && (e.data.object as { payment_intent?: string }).payment_intent === order.pi)!
    await processStripeEvent(ev, `digest-${ev.id}`)
    expect((await one(`select count(*)::int n, sum(amount_cents)::int s from public.refunds where order_id = $1`, [order.id]))).toEqual({ n: 1, s: price })

    // A second try, from the button or directly, returns nothing more.
    expect(await loadMissedWalkCredits(o.session)).toEqual([])
    expect(await refundMissedWalkCredit(o.session, { shiftId: b.shiftId })).toMatchObject({ ok: false, code: 'NOTHING_TO_REFUND' })
    expect(await redirectOf(refundMissedWalkAction(fd({ shiftId: b.shiftId })))).toBe('/app/credit?refund=failed')
    expect(stripe().intents.get(order.pi)!.refunded).toBe(price)

    // Another owner cannot refund this walk.
    const other = await readyOwner({ first: 'Mallory' })
    expect(await refundMissedWalkCredit(other.session, { shiftId: b.shiftId })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })

  it('credits unclaimed walks, applies the credit to the next weekly bill, and refunds only what is left', async () => {
    const cfg = await getConfig()
    const oneOff = cfg.prices.walk30.oneOff
    const weekly = cfg.prices.walk30.recurring
    // Three missed one-off walks cover the plan's first part-week and a full two-visit week (config prices).
    expect(oneOff).toBeGreaterThanOrEqual(weekly)
    const o = await readyOwner()
    await saveCard(o)
    const missed: string[] = []
    for (const time of ['11:00', '13:00', '15:00']) {
      const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: at(dayFromToday(9), time).toISOString(), useCredit: false })
      if (!b.ok) throw new Error(b.message)
      missed.push(b.shiftId)
    }
    await q(`update public.shifts set scheduled_start = now() + interval '50 minutes' where id = any($1)`, [missed])
    await runUnclaimedJob()
    for (const id of missed) {
      expect(await one(`select state, cancel_reason, cancel_credit_cents from public.shifts where id = $1`, [id])).toEqual({ state: 'cancelled', cancel_reason: 'unclaimed', cancel_credit_cents: oneOff })
    }
    expect(await balance(o.household)).toBe(3 * oneOff)

    // A plan with two visits a week; Sunday's bill uses the credit first and charges the card nothing.
    let wed = dayFromToday(3)
    while (weekdayOf(wed) !== 3) wed = addLocalDays(wed, 1)
    const sunday = weekEndSunday(wed)
    const visits = [1, 4].map((weekday) => ({ service: 'walk30', weekday, startLocalTime: '08:00', dogIds: o.dogs }))
    const plan = await startPlan(o.session, { visits, startDate: wed }, at(addLocalDays(wed, -1), '12:00'))
    if (!plan.ok) throw new Error(plan.message)
    // Starting the plan paid its first part-week from the credit too.
    const balanceBeforeBill = await balance(o.household)
    expect(balanceBeforeBill).toBeLessThan(3 * oneOff)
    expect(balanceBeforeBill).toBeGreaterThanOrEqual(2 * weekly)
    const intentsBefore = stripe().intents.size
    await runBilling(at(sunday, '18:00'))
    const week = await one(`select status, amount_cents, credit_applied_cents, card_cents, stripe_payment_intent_id from public.orders where plan_id = $1 and period_start = $2`, [
      plan.planId,
      addLocalDays(sunday, 1),
    ])
    expect(week).toEqual({ status: 'paid', amount_cents: 2 * weekly, credit_applied_cents: 2 * weekly, card_cents: 0, stripe_payment_intent_id: null })
    expect(stripe().intents.size).toBe(intentsBefore)
    expect(await balance(o.household)).toBe(balanceBeforeBill - 2 * weekly)

    // Only the credit that is left can go back to the card, across both walks, and only once.
    const left = await balance(o.household)
    let refunded = 0
    // Each offer is capped by the balance, so the page is read again after each refund, as it reloads.
    for (let offers = await loadMissedWalkCredits(o.session); offers.length > 0; offers = await loadMissedWalkCredits(o.session)) {
      expect(offers.every((m) => m.reason === 'unclaimed_cancel' && m.refundableCents <= left - refunded)).toBe(true)
      const r = await refundMissedWalkCredit(o.session, { shiftId: offers[0]!.shiftId })
      if (!r.ok) throw new Error(r.message)
      refunded += r.refundCents
    }
    expect(refunded).toBeGreaterThan(0)
    expect(refunded).toBe(left)
    expect(await balance(o.household)).toBe(0)
    const cardBack = await q(`select r.amount_cents from public.refunds r join public.shifts s on s.order_id = r.order_id where s.id = any($1)`, [missed])
    expect(cardBack.reduce((t, r) => t + r.amount_cents, 0)).toBe(left)
    for (const id of missed) expect(await refundMissedWalkCredit(o.session, { shiftId: id })).toMatchObject({ ok: false })
  })

  it('keeps the ledger append-only and never below zero', async () => {
    const o = await readyOwner()
    await q(`select public.grant_credit($1, 500, 'goodwill', null, null, 'test', null)`, [o.household])
    await expect(q(`update public.credit_ledger set delta_cents = 50000 where household_id = $1`, [o.household])).rejects.toThrow()
    await expect(q(`delete from public.credit_ledger where household_id = $1`, [o.household])).rejects.toThrow()
    await expect(q(`insert into public.credit_ledger (household_id, delta_cents, reason) values ($1, -501, 'applied_to_order')`, [o.household])).rejects.toThrow()
    expect(await balance(o.household)).toBe(500)
  })
})
