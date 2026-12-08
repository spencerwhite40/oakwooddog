import { describe, expect, it } from 'vitest'
import { configSchema, defaults, loadConfig } from '../index'

describe('config', () => {
  it('defaults load and match section C', () => {
    expect(defaults.prices.walk30.recurring).toBe(2700)
    expect(defaults.pay.ramp.at(-1)).toEqual({ hoursOut: 2, cents: 3000 })
    expect(defaults.penalties.noShowCents).toBe(2500)
  })
  it('rejects a bad value', () => {
    const bad = structuredClone(defaults) as any
    bad.prices.walk30.oneOff = -1
    expect(configSchema.safeParse(bad).success).toBe(false)
  })
  it('rejects weights that do not sum to 1', () => {
    expect(() => loadConfig({ pay: { modifierWeights: { dogRating: 1, dogCount: 1, dogSize: 0, distance: 0 } } })).toThrow()
  })
  it('rejects an unordered ramp', () => {
    expect(() => loadConfig({ pay: { ramp: [{ hoursOut: 2, cents: 3000 }, { hoursOut: 72, cents: 2000 }] } })).toThrow()
  })
  it('merges overrides deeply', () => {
    const c = loadConfig({ prices: { walk30: { oneOff: 3200 } } })
    expect(c.prices.walk30.oneOff).toBe(3200)
    expect(c.prices.walk30.recurring).toBe(2700)
    expect(defaults.prices.walk30.oneOff).toBe(3000)
  })
})
