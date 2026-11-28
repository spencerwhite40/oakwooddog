import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { checkPromotion, normalizePromoCode, promotionStatus, type PromotionRule } from '../promotions'
import { quoteVisit } from '../pricing'
import { zonedToUtc } from '../time'

const now = zonedToUtc('2026-12-01', '08:00')
const rule: PromotionRule = {
  id: 'p1',
  code: 'WELCOME20',
  name: 'Welcome',
  kind: 'percent',
  value: 20,
  services: [],
  tiers: [],
  startsAt: zonedToUtc('2026-11-01', '00:00'),
  endsAt: zonedToUtc('2026-12-31', '00:00'),
  maxRedemptions: null,
  redeemedCount: 0,
  newCustomersOnly: false,
  active: true,
}
const ctx = { service: 'walk30' as const, tier: 'one_off' as const, now, isNewCustomer: true }

describe('promotions (D-19, E1 step 3)', () => {
  it('a running percent code lowers the base only, never the surcharges', () => {
    const p = checkPromotion(rule, ctx)
    expect(p).toEqual({ ok: true, data: { kind: 'percent', value: 20 } })
    const q = quoteVisit({ service: 'walk30', tier: 'one_off', dogCount: 1, start: new Date(now.getTime() + 3600_000), now, distanceMiles: 0, holidays: [], promotion: p.ok ? p.data : null }, cfg)
    expect(q.ok && q.data.promotionCents).toBe(560)
    expect(q.ok && q.data.sameDayCents).toBe(1000)
    expect(q.ok && q.data.customerPriceCents).toBe(2800 - 560 + 1000)
  })

  it('an amount code becomes cents', () => {
    expect(checkPromotion({ ...rule, kind: 'amount_cents', value: 500 }, ctx)).toEqual({ ok: true, data: { kind: 'amount', cents: 500 } })
  })

  it('ends at its end date (exclusive) and waits for its start', () => {
    expect(checkPromotion(rule, { ...ctx, now: rule.endsAt! }).ok).toBe(false)
    expect(checkPromotion(rule, { ...ctx, now: new Date(rule.endsAt!.getTime() - 1) }).ok).toBe(true)
    expect(checkPromotion(rule, { ...ctx, now: new Date(rule.startsAt!.getTime() - 1) }).ok).toBe(false)
    expect(promotionStatus(rule, new Date(rule.startsAt!.getTime() - 1))).toBe('scheduled')
    expect(promotionStatus({ ...rule, active: false }, now)).toBe('ended')
  })

  it('honours service, tier, cap and new-customers-only limits', () => {
    expect(checkPromotion({ ...rule, services: ['walk60'] }, ctx).ok).toBe(false)
    expect(checkPromotion({ ...rule, services: ['walk30'] }, ctx).ok).toBe(true)
    expect(checkPromotion({ ...rule, tiers: ['recurring'] }, ctx)).toMatchObject({ ok: false, message: 'This code covers plan visits only.' })
    expect(checkPromotion({ ...rule, tiers: ['one_off'] }, { ...ctx, tier: 'recurring' })).toMatchObject({ ok: false, message: 'This code does not cover plan visits.' })
    expect(checkPromotion({ ...rule, maxRedemptions: 3, redeemedCount: 3 }, ctx)).toMatchObject({ ok: false, message: 'This code has been fully used.' })
    expect(promotionStatus({ ...rule, maxRedemptions: 3, redeemedCount: 3 }, now)).toBe('used_up')
    expect(checkPromotion({ ...rule, newCustomersOnly: true }, { ...ctx, isNewCustomer: false }).ok).toBe(false)
    expect(checkPromotion({ ...rule, startsAt: null, endsAt: null }, ctx).ok).toBe(true)
  })

  it('normalises codes', () => {
    expect(normalizePromoCode('  welcome20 ')).toBe('WELCOME20')
  })
})
