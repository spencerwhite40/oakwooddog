import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { defaults as cfg, loadConfig, sizeClasses } from '@opc/config'
import { maxRateKeepingTake, modifierScore, monotonicPay, payFor, postedPay, rampRate, type PayShift } from '../pay'

const now = new Date('2026-12-01T12:00:00Z')
const hoursOut = (h: number) => new Date(now.getTime() + h * 3_600_000)
const neutral = (over: Partial<PayShift> = {}): PayShift => ({
  start: hoursOut(72),
  durationMin: 30,
  customerPriceCents: 2500,
  dogs: [{ sizeClass: 'small', avgStars: null }],
  distanceMiles: 0,
  ...over,
})

describe('rampRate', () => {
  it.each([
    [100, 2000], [73, 2000], [72, 2000], [49, 2000], [48, 2200], [25, 2200], [24, 2400], [13, 2400],
    [12, 2600], [7, 2600], [6, 2800], [3, 2800], [2, 3000], [1, 3000], [0, 3000],
  ])('%f hours out = %i', (h, c) => expect(rampRate(cfg.pay.ramp, h)).toBe(c))
})

describe('postedPay (E3) spec table', () => {
  it.each([
    [30, 2500, 72, 2000, 1167, 1333],
    [30, 2500, 2, 3000, 1750, 750],
    [60, 4200, 72, 2000, 2167, 2033],
    [60, 4200, 2, 3000, 3250, 950],
  ])('%i min, $%i, %i h out', (durationMin, price, h, rate, pay, take) => {
    const r = postedPay(neutral({ durationMin, customerPriceCents: price, start: hoursOut(h) }), now, cfg)
    expect(r).toMatchObject({ rateCentsPerHr: rate, payCents: pay, takeCents: take, takeFloorApplied: false })
  })

  it('treats a 5-star dog like an unrated one', () => {
    expect(postedPay(neutral({ dogs: [{ sizeClass: 'small', avgStars: 5 }] }), now, cfg).rateCentsPerHr).toBe(2000)
  })

  it('adds the modifier for a 2-dog large low-rated walk far away', () => {
    const s = neutral({ dogs: [{ sizeClass: 'large', avgStars: 1 }, { sizeClass: 'small', avgStars: 5 }], distanceMiles: 4, customerPriceCents: 3600 })
    const m = modifierScore(s, cfg)
    expect(m).toMatchObject({ R: 1, C: 1, Z: 0.67, D: 1 })
    expect(postedPay(s, now, cfg).rateCentsPerHr).toBe(2000 + Math.round((0.4 + 0.2 + 0.134 + 0.2) * 400))
  })

  it('clamps to the band', () => {
    const s = neutral({ start: hoursOut(1), dogs: [{ sizeClass: 'giant', avgStars: 1 }, { sizeClass: 'giant', avgStars: 1 }], distanceMiles: 10, customerPriceCents: 9000 })
    const r = postedPay(s, now, cfg)
    expect(r.rateCentsPerHr).toBe(3000)
    expect(r.reasons.some((x) => x.kind === 'band_clamp')).toBe(true)
  })

  it('applies the take floor and lets it win over the band', () => {
    const r = postedPay(neutral({ start: hoursOut(1), customerPriceCents: 1200 }), now, cfg)
    expect(r.takeFloorApplied).toBe(true)
    expect(r.takePerHrCents).toBeGreaterThanOrEqual(500)
    expect(r.rateCentsPerHr).toBeLessThan(2000)
  })

  it('handles a price too low to pay anything', () => {
    expect(maxRateKeepingTake(100, 35, 500)).toBe(0)
  })

  it('maxRateKeepingTake is the highest safe rate', () => {
    fc.assert(
      fc.property(fc.integer({ min: 500, max: 20000 }), fc.integer({ min: 10, max: 125 }), (price, T) => {
        const r = maxRateKeepingTake(price, T, 500)
        const minTake = Math.ceil((500 * T) / 60)
        if (r > 0) expect(price - payFor(r, T)).toBeGreaterThanOrEqual(minTake)
        if (price - payFor(r + 1, T) >= minTake) expect(price - payFor(r + 1, T)).toBeLessThan(minTake)
      }),
    )
  })
})

const shiftArb = fc.record({
  h: fc.double({ min: 0, max: 200, noNaN: true }),
  durationMin: fc.constantFrom(15, 30, 60),
  price: fc.integer({ min: 1800, max: 9000 }),
  stars: fc.option(fc.double({ min: 1, max: 5, noNaN: true }), { nil: null }),
  size: fc.constantFrom(...sizeClasses),
  dogs: fc.constantFrom(1, 2),
  dist: fc.double({ min: 0, max: 8, noNaN: true }),
})
const build = (a: { h: number; durationMin: number; price: number; stars: number | null; size: (typeof sizeClasses)[number]; dogs: number; dist: number }): PayShift => ({
  start: hoursOut(a.h),
  durationMin: a.durationMin,
  customerPriceCents: a.price,
  dogs: Array.from({ length: a.dogs }, () => ({ sizeClass: a.size, avgStars: a.stars })),
  distanceMiles: a.dist,
})

describe('postedPay properties', () => {
  it('stays inside the band unless the take floor applies', () => {
    fc.assert(
      fc.property(shiftArb, (a) => {
        const r = postedPay(build(a), now, cfg)
        if (!r.takeFloorApplied) {
          expect(r.rateCentsPerHr).toBeGreaterThanOrEqual(2000)
          expect(r.rateCentsPerHr).toBeLessThanOrEqual(3000)
        }
        expect(r.takePerHrCents).toBeGreaterThanOrEqual(r.takeFloorApplied ? 499 : -Infinity)
      }),
    )
  })

  it('never falls as the start nears', () => {
    fc.assert(
      fc.property(shiftArb, fc.double({ min: 0, max: 100, noNaN: true }), (a, dh) => {
        const far = postedPay(build({ ...a, h: a.h + dh }), now, cfg)
        const near = postedPay(build(a), now, cfg)
        expect(near.payCents).toBeGreaterThanOrEqual(far.payCents)
      }),
    )
  })

  it('lower-rated dogs never reduce pay', () => {
    fc.assert(
      fc.property(shiftArb, fc.double({ min: 1, max: 5, noNaN: true }), fc.double({ min: 1, max: 5, noNaN: true }), (a, s1, s2) => {
        const [lo, hi] = s1 < s2 ? [s1, s2] : [s2, s1]
        expect(postedPay(build({ ...a, stars: lo }), now, cfg).payCents).toBeGreaterThanOrEqual(postedPay(build({ ...a, stars: hi }), now, cfg).payCents)
      }),
    )
  })

  it('more dogs never reduce pay at the same price', () => {
    fc.assert(
      fc.property(shiftArb, (a) => {
        expect(postedPay(build({ ...a, dogs: 2 }), now, cfg).payCents).toBeGreaterThanOrEqual(postedPay(build({ ...a, dogs: 1 }), now, cfg).payCents)
      }),
    )
  })

  it('is deterministic', () => {
    fc.assert(fc.property(shiftArb, (a) => { expect(postedPay(build(a), now, cfg)).toEqual(postedPay(build(a), now, cfg)) }))
  })
})

describe('monotonicPay (E4)', () => {
  it('never decreases', () => {
    const c = postedPay(neutral(), now, cfg)
    expect(monotonicPay(null, c)).toEqual({ rateCentsPerHr: 2000, payCents: 1167 })
    expect(monotonicPay({ rateCentsPerHr: 2400, payCents: 1400 }, c)).toEqual({ rateCentsPerHr: 2400, payCents: 1400 })
  })
})

describe('config', () => {
  it('reads values from config, not code', () => {
    const c2 = loadConfig({ pay: { bufferMinutes: 0 } })
    expect(postedPay(neutral(), now, c2).payCents).toBe(1000)
  })
})
