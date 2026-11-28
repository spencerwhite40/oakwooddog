import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { cancelOutcome, cancelTierWords, rescheduleOutcome, visitShare } from '../ownerChanges'

const start = new Date('2026-12-10T15:00:00Z')
const at = (hoursBefore: number, minutes = 0) => new Date(start.getTime() - hoursBefore * 3_600_000 - minutes * 60_000)
const card = { creditCents: 0, cardCents: 2500 }

describe('cancelOutcome (WP-3.15, E2, E9, E10)', () => {
  it('is free at 25 hours, 50% at 20 hours and 75% at 8 hours on a $25 visit', () => {
    expect(cancelOutcome({ priceCents: 2500, start, now: at(25), paid: card, choice: 'credit', walkerClaimed: false }, cfg)).toMatchObject({
      feeCents: 0,
      remainderCents: 2500,
      toCreditCents: 2500,
      toCardCents: 0,
    })
    expect(cancelOutcome({ priceCents: 2500, start, now: at(20), paid: card, choice: 'credit', walkerClaimed: false }, cfg)).toMatchObject({ feeCents: 1250, toCreditCents: 1250 })
    expect(cancelOutcome({ priceCents: 2500, start, now: at(8), paid: card, choice: 'credit', walkerClaimed: false }, cfg)).toMatchObject({ feeCents: 1875, toCreditCents: 625 })
  })

  it('honors the 24:00, 23:59, 12:00 and 11:59 boundaries', () => {
    const f = (now: Date) => cancelOutcome({ priceCents: 2500, start, now, paid: card, choice: 'credit', walkerClaimed: false }, cfg).feeCents
    expect([f(at(24)), f(at(23, 59)), f(at(12)), f(at(11, 59)), f(at(0))]).toEqual([0, 1250, 1250, 1875, 1875])
  })

  it('sends the remainder to the card when the owner chooses it', () => {
    const r = cancelOutcome({ priceCents: 2500, start, now: at(20), paid: card, choice: 'card', walkerClaimed: false }, cfg)
    expect(r).toMatchObject({ feeCents: 1250, toCardCents: 1250, toCreditCents: 0, cardAvailableCents: 1250 })
  })

  it('returns the credit-paid part as credit even with the card choice (E9 step 6)', () => {
    const r = cancelOutcome({ priceCents: 2500, start, now: at(30), paid: { creditCents: 1000, cardCents: 1500 }, choice: 'card', walkerClaimed: false }, cfg)
    expect(r).toMatchObject({ toCardCents: 1500, toCreditCents: 1000 })
    const half = cancelOutcome({ priceCents: 2500, start, now: at(20), paid: { creditCents: 1000, cardCents: 1500 }, choice: 'card', walkerClaimed: false }, cfg)
    expect(half.toCardCents + half.toCreditCents).toBe(1250)
    expect(half.toCardCents).toBe(750)
  })

  it('a visit paid fully by credit has nothing to refund to a card', () => {
    const r = cancelOutcome({ priceCents: 2500, start, now: at(30), paid: { creditCents: 2500, cardCents: 0 }, choice: 'card', walkerClaimed: false }, cfg)
    expect(r).toMatchObject({ toCardCents: 0, toCreditCents: 2500, cardAvailableCents: 0 })
  })

  it('pays the walker the smaller of $5 and 25% of the fee, only on a claimed walk with a fee', () => {
    const bonus = (price: number, now: Date, claimed = true) => cancelOutcome({ priceCents: price, start, now, paid: { creditCents: 0, cardCents: price }, choice: 'credit', walkerClaimed: claimed }, cfg).walkerBonusCents
    expect(bonus(2800, at(20))).toBe(350) // $14 fee
    expect(bonus(2800, at(8))).toBe(500) // $21 fee
    expect(bonus(3000, at(8))).toBe(500) // $22.50 fee
    expect(bonus(2800, at(30))).toBe(0) // no fee
    expect(bonus(2800, at(8), false)).toBe(0) // nobody had claimed it
  })
})

describe('visitShare', () => {
  it('is the whole order for a one-off visit', () => {
    expect(visitShare({ amountCents: 2800, creditCents: 800, cardCents: 2000, cardRefundableCents: 2000 }, 2800)).toEqual({ creditCents: 800, cardCents: 2000 })
  })
  it('spreads a plan week by price and never refunds more than is left on the card', () => {
    expect(visitShare({ amountCents: 5000, creditCents: 0, cardCents: 5000, cardRefundableCents: 5000 }, 2500)).toEqual({ creditCents: 0, cardCents: 2500 })
    expect(visitShare({ amountCents: 5000, creditCents: 1000, cardCents: 4000, cardRefundableCents: 1000 }, 2500)).toEqual({ creditCents: 1500, cardCents: 1000 })
  })
})

describe('rescheduleOutcome (E11)', () => {
  it('is free at 24 hours or more and charges or credits the price difference', () => {
    expect(rescheduleOutcome({ oldPriceCents: 2800, oldStart: start, newPriceCents: 3800, now: at(30) }, cfg)).toEqual({ free: true, feeCents: 0, pct: 0, differenceCents: 1000 })
    expect(rescheduleOutcome({ oldPriceCents: 3800, oldStart: start, newPriceCents: 2800, now: at(30) }, cfg)).toMatchObject({ free: true, differenceCents: -1000 })
  })
  it('under 24 hours keeps the E2 fee for the original time and books the new time', () => {
    expect(rescheduleOutcome({ oldPriceCents: 2800, oldStart: start, newPriceCents: 2800, now: at(20) }, cfg)).toEqual({ free: false, feeCents: 1400, pct: 50, differenceCents: 1400 })
    expect(rescheduleOutcome({ oldPriceCents: 2800, oldStart: start, newPriceCents: 2800, now: at(8) }, cfg)).toMatchObject({ feeCents: 2100, differenceCents: 2100 })
  })
})

describe('cancelTierWords', () => {
  it('names each tier from config', () => {
    expect(cancelTierWords('free', cfg)).toMatch(/24 or more hours/)
    expect(cancelTierWords('late', cfg)).toMatch(/^50%/)
    expect(cancelTierWords('very_late', cfg)).toMatch(/^75%.*12 hours/)
  })

  it('never returns more than was paid for the visit', () => {
    const out = cancelOutcome({ priceCents: 2500, start, now: at(30), paid: { creditCents: 0, cardCents: 1000 }, choice: 'credit', walkerClaimed: false }, cfg)
    expect(out.toCreditCents + out.toCardCents).toBe(1000)
    const none = cancelOutcome({ priceCents: 2500, start, now: at(30), paid: { creditCents: 0, cardCents: 0 }, choice: 'card', walkerClaimed: false }, cfg)
    expect(none.toCreditCents + none.toCardCents).toBe(0)
  })
})
