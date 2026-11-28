import { beforeAll, describe, expect, it } from 'vitest'
import { at, balance, call, claimAs, dayFromToday, newWalker, one, q, readyOwner, saveCard, stripe, tok, walkThrough, type Owner } from './fixtures'

// Scenario: cancellation tiers and reschedules (E2, E9, E10, E11; Z-18). Free at 24 hours or more, 50% under
// 24, 75% under 12, 100% when nobody comes to the door; the rest back as credit or, on request, to the card;
// the walker of a claimed walk gets min($5, 25% of the fee). A reschedule 24 hours or more out is free; a later
// one keeps the fee for the old time; a cheaper new time comes back as credit, a dearer one is charged.

const { addHours, addLocalDays } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { bookOneOff } = await import('@/server/booking')
const { cancelWalk, quoteReschedule, rescheduleWalk } = await import('@/server/walkChanges')
const noShowRoute = await import('@/app/api/walker/shifts/[id]/owner-no-show/route')

beforeAll(async () => {
  await q(`delete from public.holidays`)
  for (let i = 0; i < 4; i++) await newWalker()
})

async function book(o: Owner, start: Date, now = addHours(start, -72)) {
  const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: false }, now)
  if (!b.ok) throw new Error(b.message)
  return b
}
const bonusLines = (shift: string) => q(`select walker_id, pay_cents from public.payout_lines where shift_id = $1 and kind = 'cancellation_pay'`, [shift])
const penalties = async (walker: string) =>
  one(
    `select (select count(*)::int from public.strikes where walker_id = $1) strikes, (select count(*)::int from public.deductions where walker_id = $1) deductions`,
    [walker],
  )

describe('cancellation tiers', () => {
  it('charges 0, 50 and 75% by hours out, credits the rest and pays the walker of a claimed walk', async () => {
    const cfg = await getConfig()
    expect(cfg.cancellation).toMatchObject({ freeHours: 24, lateFeePct: 50, veryLateHours: 12, veryLateFeePct: 75, ownerNoShowFeePct: 100, walkerCancelBonusCents: 500, walkerCancelBonusMaxPctOfFee: 25 })
    const price = cfg.prices.walk30.oneOff
    const o = await readyOwner()
    await saveCard(o)
    const day = dayFromToday(5)
    for (const [hours, pct, time] of [
      [24, 0, '08:00'],
      [23.5, 50, '10:00'],
      [12, 50, '12:00'],
      [11.9, 75, '14:00'],
      [1, 75, '16:00'],
    ] as const) {
      const start = at(day, time)
      const b = await book(o, start)
      const w = await newWalker()
      expect(await claimAs(w, b.shiftId)).toMatchObject({ ok: true })
      const before = await balance(o.household)
      const fee = Math.round((price * pct) / 100)
      const bonus = Math.min(500, Math.floor(fee / 4))
      const r = await cancelWalk(o.session, { shiftId: b.shiftId }, addHours(start, -hours))
      expect({ hours, ...r }).toEqual({ hours, ok: true, feeCents: fee, toCreditCents: price - fee, toCardCents: 0, refundFailed: false, walkerBonusCents: bonus })
      expect((await balance(o.household)) - before).toBe(price - fee)
      expect(await bonusLines(b.shiftId)).toEqual(bonus > 0 ? [{ walker_id: w, pay_cents: bonus }] : [])
      // The walker is not penalized for the owner's cancel.
      expect(await penalties(w)).toEqual({ strikes: 0, deductions: 0 })
    }
  })

  it('returns the remainder to the card when the owner asks', async () => {
    const price = (await getConfig()).prices.walk30.oneOff
    const o = await readyOwner()
    await saveCard(o)
    const start = at(dayFromToday(6), '09:00')
    const b = await book(o, start)
    const before = await balance(o.household)
    const r = await cancelWalk(o.session, { shiftId: b.shiftId, choice: 'card' }, addHours(start, -20))
    expect(r).toMatchObject({ ok: true, feeCents: price / 2, toCardCents: price / 2, toCreditCents: 0, refundFailed: false, walkerBonusCents: 0 })
    expect(await balance(o.household)).toBe(before)
    const order = await one(`select status, stripe_payment_intent_id pi from public.orders where id = (select order_id from public.shifts where id = $1)`, [b.shiftId])
    expect(order.status).toBe('partially_refunded')
    expect(stripe().intents.get(order.pi)!.refunded).toBe(price / 2)
    expect(await q(`select reason::text, delta_cents from public.credit_ledger where shift_id = $1 order by id`, [b.shiftId])).toEqual([
      { reason: 'owner_cancel_remainder', delta_cents: price / 2 },
      { reason: 'refunded_to_card', delta_cents: -price / 2 },
    ])
    // A free cancel to the card returns everything.
    const start2 = at(dayFromToday(7), '09:00')
    const b2 = await book(o, start2)
    expect(await cancelWalk(o.session, { shiftId: b2.shiftId, choice: 'card' }, addHours(start2, -30))).toMatchObject({ ok: true, feeCents: 0, toCardCents: price })
  })

  it('charges 100% when nobody comes to the door, and pays the walker the bonus', async () => {
    const price = (await getConfig()).prices.walk30.oneOff
    const o = await readyOwner()
    await saveCard(o)
    const b = await book(o, at(dayFromToday(5), '18:00'))
    const w = await newWalker()
    await walkThrough(b.shiftId, w, o.dogs, 'arrived')
    // Too soon: the walker must wait the full 15 minutes.
    const early = await call(noShowRoute.POST, { token: tok(w), id: b.shiftId, body: { confirm: true } })
    expect(early.json.code).toBe('TOO_SOON')
    await q(`update public.shifts set arrived_at = now() - interval '16 minutes' where id = $1`, [b.shiftId])
    const before = await balance(o.household)
    const r = await call(noShowRoute.POST, { token: tok(w), id: b.shiftId, body: { confirm: true } })
    expect(r.json).toEqual({ ok: true, data: { bonusCents: Math.min(500, Math.floor(price / 4)), feePct: 100 } })
    expect(await one(`select state, cancel_reason, cancel_fee_cents, cancel_credit_cents from public.shifts where id = $1`, [b.shiftId])).toEqual({
      state: 'cancelled',
      cancel_reason: 'owner_no_show',
      cancel_fee_cents: price,
      cancel_credit_cents: 0,
    })
    expect(await balance(o.household)).toBe(before)
    expect(await bonusLines(b.shiftId)).toEqual([{ walker_id: w, pay_cents: Math.min(500, Math.floor(price / 4)) }])
    // Repeating it changes nothing.
    const again = await call(noShowRoute.POST, { token: tok(w), id: b.shiftId, body: { confirm: true } })
    expect(again.json.ok).toBe(false)
    expect(await bonusLines(b.shiftId)).toHaveLength(1)
  })
})

describe('reschedules (Z-18)', () => {
  it('moves a claimed walk free 24 hours or more out, releasing the walker with no penalty', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const start = at(dayFromToday(6), '09:00')
    const b = await book(o, start)
    const w = await newWalker()
    expect(await claimAs(w, b.shiftId)).toMatchObject({ ok: true })
    const now = addHours(start, -30)
    const to = at(dayFromToday(6), '15:00')
    const quote = await quoteReschedule(o.session, { shiftId: b.shiftId, start: to.toISOString() }, now)
    expect(quote).toMatchObject({ ok: true, data: { free: true, feeCents: 0, differenceCents: 0 } })
    const r = await rescheduleWalk(o.session, { shiftId: b.shiftId, start: to.toISOString(), expectedDifferenceCents: 0 }, now)
    expect(r).toEqual({ ok: true, start: to.toISOString(), feeCents: 0, differenceCents: 0, chargedCents: 0, creditCents: 0, releasedWalker: true })
    expect(await one(`select state, walker_id, scheduled_start from public.shifts where id = $1`, [b.shiftId])).toEqual({ state: 'open', walker_id: null, scheduled_start: to })
    expect(await penalties(w)).toEqual({ strikes: 0, deductions: 0 })
    expect(await bonusLines(b.shiftId)).toEqual([])
  })

  it('keeps the fee for the old time on a late reschedule and charges it, with the walker bonus', async () => {
    const price = (await getConfig()).prices.walk30.oneOff
    const o = await readyOwner()
    await saveCard(o)
    const start = at(dayFromToday(6), '11:00')
    const b = await book(o, start)
    const w = await newWalker()
    expect(await claimAs(w, b.shiftId)).toMatchObject({ ok: true })
    const now = addHours(start, -20)
    const to = at(dayFromToday(7), '11:00')
    const quote = await quoteReschedule(o.session, { shiftId: b.shiftId, start: to.toISOString() }, now)
    if (!quote.ok) throw new Error(quote.message)
    expect(quote.data).toMatchObject({ free: false, feeCents: price / 2, differenceCents: price / 2 })
    // A stale quote is refused rather than charged.
    expect(await rescheduleWalk(o.session, { shiftId: b.shiftId, start: to.toISOString(), expectedDifferenceCents: 0 }, now)).toMatchObject({ ok: false, code: 'PRICE_CHANGED' })
    const r = await rescheduleWalk(o.session, { shiftId: b.shiftId, start: to.toISOString(), expectedDifferenceCents: price / 2 }, now)
    expect(r).toMatchObject({ ok: true, feeCents: price / 2, differenceCents: price / 2, chargedCents: price / 2, creditCents: 0, releasedWalker: true })
    const fee = await one(`select status, amount_cents, card_cents, stripe_payment_intent_id pi from public.orders where household_id = $1 and kind = 'fee'`, [o.household])
    expect(fee).toMatchObject({ status: 'paid', amount_cents: price / 2, card_cents: price / 2 })
    expect(stripe().intents.get(fee.pi)).toMatchObject({ amount: price / 2, status: 'succeeded' })
    expect(await bonusLines(b.shiftId)).toEqual([{ walker_id: w, pay_cents: Math.min(500, Math.floor(price / 8)) }])
    expect(await penalties(w)).toEqual({ strikes: 0, deductions: 0 })
  })

  it('credits the difference when the new time costs less', async () => {
    const cfg = await getConfig()
    const o = await readyOwner()
    await saveCard(o)
    const holiday = dayFromToday(8)
    await q(`insert into public.holidays (date, name) values ($1, 'Test holiday') on conflict do nothing`, [holiday])
    const start = at(holiday, '10:00')
    const b = await book(o, start)
    expect(b.chargedCents).toBe(cfg.prices.walk30.oneOff + cfg.surcharges.holidayCents)
    const to = at(addLocalDays(holiday, 1), '10:00')
    const now = addHours(start, -48)
    const before = await balance(o.household)
    const r = await rescheduleWalk(o.session, { shiftId: b.shiftId, start: to.toISOString() }, now)
    expect(r).toMatchObject({ ok: true, feeCents: 0, differenceCents: -cfg.surcharges.holidayCents, chargedCents: 0, creditCents: cfg.surcharges.holidayCents, releasedWalker: false })
    expect((await balance(o.household)) - before).toBe(cfg.surcharges.holidayCents)
    expect(await one(`select customer_price_cents, holiday from public.shifts where id = $1`, [b.shiftId])).toEqual({ customer_price_cents: cfg.prices.walk30.oneOff, holiday: false })
    expect(await one(`select reason::text from public.credit_ledger where shift_id = $1 and delta_cents > 0`, [b.shiftId])).toEqual({ reason: 'reschedule_difference' })
    await q(`delete from public.holidays where date = $1`, [holiday])
  })
})
