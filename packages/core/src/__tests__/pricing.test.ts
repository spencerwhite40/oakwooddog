import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { quoteVisit, extraDogPrice, type QuoteInput } from '../pricing'
import { zonedToUtc } from '../time'

const now = zonedToUtc('2026-12-01', '08:00')
const later = zonedToUtc('2026-12-03', '10:00')
const base: QuoteInput = { service: 'walk30', tier: 'one_off', dogCount: 1, start: later, distanceMiles: 0.5, promotion: null, now, holidays: [] }

const price = (over: Partial<QuoteInput>) => {
  const r = quoteVisit({ ...base, ...over }, cfg)
  if (!r.ok) throw new Error(r.message)
  return r.data
}

describe('quoteVisit (E1)', () => {
  it.each([
    ['walk30', 'one_off', 1, 3000],
    ['walk30', 'one_off', 2, 4000],
    ['walk30', 'recurring', 1, 2700],
    ['walk30', 'recurring', 2, 3500],
    ['walk60', 'one_off', 1, 4500],
    ['walk60', 'one_off', 2, 5700],
    ['walk60', 'recurring', 1, 4200],
    ['walk60', 'recurring', 2, 5200],
    ['checkin15', 'one_off', 1, 2200],
    ['checkin15', 'one_off', 2, 2700],
    ['checkin15', 'recurring', 1, 1900],
    ['checkin15', 'recurring', 2, 2400],
  ] as const)('%s %s %i dogs = %i', (service, tier, dogCount, cents) => {
    expect(price({ service, tier, dogCount, forPlan: true }).customerPriceCents).toBe(cents)
  })

  it('adds the same-day surcharge under 12 hours', () => {
    const q = price({ start: zonedToUtc('2026-12-01', '19:30') })
    expect(q.sameDay).toBe(true)
    expect(q.customerPriceCents).toBe(4000)
    expect(price({ start: zonedToUtc('2026-12-01', '20:00') }).sameDay).toBe(false)
  })

  it('adds the holiday surcharge on a listed local date', () => {
    const q = price({ start: zonedToUtc('2026-12-25', '10:00'), holidays: ['2026-12-25'] })
    expect(q.holidayCents).toBe(1500)
    expect(q.customerPriceCents).toBe(4500)
  })

  it('uses the local date for holidays, not UTC', () => {
    // 11pm Dec 24 local is Dec 25 in UTC
    expect(price({ start: zonedToUtc('2026-12-24', '23:00'), holidays: ['2026-12-25'] }).holiday).toBe(false)
  })

  it('adds the out-of-area surcharge beyond the service radius', () => {
    expect(price({ distanceMiles: 2 }).outOfArea).toBe(false)
    const q = price({ distanceMiles: 2.01 })
    expect(q.outOfAreaCents).toBe(500)
    expect(q.customerPriceCents).toBe(3500)
  })

  it('applies a 20% promotion to the base only', () => {
    const q = price({ promotion: { kind: 'percent', value: 20 }, start: zonedToUtc('2026-12-01', '12:00') })
    expect(q.promotionCents).toBe(600)
    expect(q.customerPriceCents).toBe(3000 - 600 + 1000)
  })

  it('rounds percent promotions half up and never goes below zero', () => {
    expect(price({ service: 'checkin15', dogCount: 2, promotion: { kind: 'percent', value: 15 } }).promotionCents).toBe(405)
    expect(price({ service: 'walk60', promotion: { kind: 'percent', value: 33 } }).promotionCents).toBe(1485)
    expect(price({ promotion: { kind: 'amount', cents: 99999 } }).discountedBaseCents).toBe(0)
    expect(price({ promotion: { kind: 'percent', value: 150 } }).discountedBaseCents).toBe(0)
  })

  it('rejects bad dog counts and recurring single purchases', () => {
    expect(quoteVisit({ ...base, dogCount: 3 }, cfg)).toMatchObject({ ok: false, code: 'TOO_MANY_DOGS' })
    expect(quoteVisit({ ...base, dogCount: 0 }, cfg)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(quoteVisit({ ...base, tier: 'recurring' }, cfg)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(quoteVisit({ ...base, service: 'nope' as never }, cfg)).toMatchObject({ ok: false })
  })

  it('prices removed extra dogs', () => {
    expect(extraDogPrice('walk30', 'one_off', 1, cfg)).toBe(1000)
    expect(extraDogPrice('walk60', 'recurring', 1, cfg)).toBe(1000)
  })
})
