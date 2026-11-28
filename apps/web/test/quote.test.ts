import { describe, expect, it } from 'vitest'
import { defaults, loadConfig, serviceCodes, type ServiceCode } from '@opc/config'
import { quoteVisit } from '@opc/core'
import { weeklyQuote } from '@/lib/quote'

/** 20 inputs across every service, 1 to 7 visits, 1 or 2 dogs, inside and outside the area. */
function samples(): { service: ServiceCode; visitsPerWeek: number; dogs: number; outOfArea: boolean }[] {
  const out = []
  for (let i = 0; i < 20; i++) {
    out.push({ service: serviceCodes[i % serviceCodes.length]!, visitsPerWeek: (i % 7) + 1, dogs: (i % 2) + 1, outOfArea: i % 5 === 0 })
  }
  return out
}

describe('weekly cost calculator (WP-1.3, G-19)', () => {
  const now = new Date('2026-11-02T15:00:00Z')
  const start = new Date(now.getTime() + 7 * 24 * 3600_000)

  for (const cfg of [defaults, loadConfig({ prices: { walk30: { oneOff: 2990, recurring: 2610 } }, recurring: { minVisitsPerWeek: 3 } })]) {
    it(`matches quoteVisit on 20 sample inputs (${cfg === defaults ? 'defaults' : 'changed config'})`, () => {
      const list = samples()
      expect(list).toHaveLength(20)
      for (const s of list) {
        const w = weeklyQuote(s, cfg, now)
        if ('error' in w) throw new Error(w.error)
        const base = { service: s.service, dogCount: s.dogs, start, now, holidays: [], distanceMiles: s.outOfArea ? cfg.surcharges.serviceAreaMiles + 1 : 0, promotion: null }
        const one = quoteVisit({ ...base, tier: 'one_off' }, cfg)
        if (!one.ok) throw new Error(one.message)
        expect(w.oneOffVisit, JSON.stringify(s)).toEqual(one.data)
        expect(w.oneOffWeekCents).toBe(one.data.customerPriceCents * s.visitsPerWeek)
        if (s.visitsPerWeek >= cfg.recurring.minVisitsPerWeek) {
          const plan = quoteVisit({ ...base, tier: 'recurring', forPlan: true }, cfg)
          if (!plan.ok) throw new Error(plan.message)
          expect(w.planVisit).toEqual(plan.data)
          expect(w.planWeekCents).toBe(plan.data.customerPriceCents * s.visitsPerWeek)
          expect(w.savingCents).toBe(w.oneOffWeekCents - w.planWeekCents!)
        } else {
          expect(w.planWeekCents).toBeNull()
          expect(w.planAllowed).toBe(false)
        }
      }
    })
  }

  it('refuses more dogs than a visit takes', () => {
    expect(weeklyQuote({ service: 'walk30', visitsPerWeek: 2, dogs: defaults.prices.walk30.maxDogs + 1 }, defaults)).toHaveProperty('error')
  })
})
