import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { dogRemovalFee, ownerCancelFee, walkerCancelBonus } from '../cancellation'

const start = new Date('2026-12-10T15:00:00Z')
const at = (hoursBefore: number, minutes = 0) => new Date(start.getTime() - hoursBefore * 3_600_000 - minutes * 60_000)
const fee = (now: Date, price = 2500) => ownerCancelFee({ customerPriceCents: price, start }, now, cfg)

describe('ownerCancelFee (E2)', () => {
  it('honors the boundaries', () => {
    expect(fee(at(24)).feeCents).toBe(0)
    expect(fee(at(23, 59)).feeCents).toBe(1250)
    expect(fee(at(12)).feeCents).toBe(1250)
    expect(fee(at(11, 59)).feeCents).toBe(1875)
    expect(fee(at(0)).feeCents).toBe(1875)
  })

  it('gives the right remainders on a $25 visit', () => {
    expect(fee(at(30)).remainderCents).toBe(2500)
    expect(fee(at(20)).remainderCents).toBe(1250)
    expect(fee(at(5)).remainderCents).toBe(625)
  })

  it('uses the full price with a same-day surcharge', () => {
    expect(fee(at(5), 3800).feeCents).toBe(2850)
  })

  it('rounds half up', () => {
    expect(fee(at(20), 2501).feeCents).toBe(1251)
    expect(fee(at(5), 2501).feeCents).toBe(1876)
  })

  it('charges 100% for an owner no-show', () => {
    expect(ownerCancelFee({ customerPriceCents: 2500, start }, at(-1), cfg, { ownerNoShow: true })).toMatchObject({ feeCents: 2500, remainderCents: 0 })
  })

  it.each(['walker_no_show', 'unclaimed_auto_cancel', 'weather_hold', 'outage', 'company_caused'] as const)('%s is credited in full', (r) => {
    expect(ownerCancelFee({ customerPriceCents: 2500, start }, at(1), cfg, { neverCharged: r })).toMatchObject({ feeCents: 0, remainderCents: 2500 })
  })

  it('charges the same percentage on removed dogs', () => {
    expect(dogRemovalFee(800, start, at(30), cfg)).toBe(0)
    expect(dogRemovalFee(800, start, at(20), cfg)).toBe(400)
    expect(dogRemovalFee(800, start, at(10), cfg)).toBe(600)
  })
})

describe('walkerCancelBonus (E10)', () => {
  it('pays the smaller of $5 and 25% of the fee, rounded down', () => {
    expect(walkerCancelBonus(1400, cfg)).toBe(350)
    expect(walkerCancelBonus(2100, cfg)).toBe(500)
    expect(walkerCancelBonus(2250, cfg)).toBe(500)
    expect(walkerCancelBonus(1251, cfg)).toBe(312)
    expect(walkerCancelBonus(0, cfg)).toBe(0)
  })
})
