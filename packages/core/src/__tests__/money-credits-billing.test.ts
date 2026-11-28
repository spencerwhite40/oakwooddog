import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { defaults as cfg } from '@opc/config'
import { assertCents, divHalfUp, formatCents, formatRate, percentFloor, percentHalfUp, sum } from '../money'
import { applyCredit, balance, closeOutRefund, grantNeedsConfirmation, isShortWalk, shortWalkCredit, splitRefund } from '../credits'
import { datesBetween, firstPeriod, isBillingWindow, minEndAt, nextRetry, nextWeekPeriod, planEndsAt, planMeetsMinimum, visitStarts, weekEndSunday } from '../billing'
import { zonedToUtc } from '../time'
import { err, ok } from '../errors'

describe('money', () => {
  it('rounds and formats', () => {
    expect(divHalfUp(5, 2)).toBe(3)
    expect(divHalfUp(-5, 2)).toBe(-3)
    expect(() => divHalfUp(1, 0)).toThrow()
    expect(percentHalfUp(2500, 50)).toBe(1250)
    expect(percentHalfUp(1251, 50)).toBe(626)
    expect(percentFloor(1251, 25)).toBe(312)
    expect(sum(1, 2, 3)).toBe(6)
    expect(() => assertCents(1.5)).toThrow()
    expect(formatCents(2500)).toBe('$25')
    expect(formatCents(1250)).toBe('$12.50')
    expect(formatCents(-350)).toBe('-$3.50')
    expect(formatCents(123456)).toBe('$1,234.56')
    expect(formatCents(2500, { alwaysCents: true })).toBe('$25.00')
    expect(formatRate(2400)).toBe('$24/hr')
    expect(ok(1)).toEqual({ ok: true, data: 1 })
    expect(err('FORBIDDEN', 'x')).toEqual({ ok: false, code: 'FORBIDDEN', message: 'x' })
  })
})

describe('credits (E9)', () => {
  it('applies credit without going negative', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5000 }), { maxLength: 50 }), fc.integer({ min: 0, max: 20000 }), (dues, start) => {
        let b = start
        for (const d of dues) {
          const { appliedCents, cardCents } = applyCredit(b, d)
          expect(appliedCents + cardCents).toBe(d)
          b -= appliedCents
          expect(b).toBeGreaterThanOrEqual(0)
        }
      }),
    )
    expect(balance([{ deltaCents: 2500, reason: 'walker_no_show' }, { deltaCents: -1000, reason: 'applied_to_order' }])).toBe(1500)
  })

  it('computes short walks', () => {
    expect(isShortWalk(23, 30)).toBe(true)
    expect(isShortWalk(24, 30)).toBe(false)
    expect(shortWalkCredit(2500, 15, 30)).toBe(1250)
    expect(shortWalkCredit(2500, 20, 30)).toBe(833)
    expect(shortWalkCredit(2500, 25, 30)).toBe(0)
    expect(shortWalkCredit(2500, 0, 0)).toBe(0)
  })

  it('splits refunds between credit and card', () => {
    expect(splitRefund(2500, { creditCents: 1000, cardCents: 1500 })).toEqual({ toCreditCents: 1000, toCardCents: 1500 })
    expect(splitRefund(1000, { creditCents: 1000, cardCents: 1500 })).toEqual({ toCreditCents: 400, toCardCents: 600 })
    expect(splitRefund(0, { creditCents: 0, cardCents: 0 })).toEqual({ toCreditCents: 0, toCardCents: 0 })
    expect(() => splitRefund(3000, { creditCents: 1000, cardCents: 1500 })).toThrow('REFUND_EXCEEDS_PAID')
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9999 }), fc.integer({ min: 0, max: 9999 }), fc.double({ min: 0, max: 1, noNaN: true }), (cr, ca, f) => {
        const r = Math.floor((cr + ca) * f)
        const s = splitRefund(r, { creditCents: cr, cardCents: ca })
        expect(s.toCreditCents + s.toCardCents).toBe(r)
        expect(s.toCardCents).toBeLessThanOrEqual(ca)
        expect(s.toCreditCents).toBeLessThanOrEqual(cr)
      }),
    )
  })

  it('closes out once, capped at card payments', () => {
    expect(closeOutRefund(3000, 10000)).toEqual({ refundCents: 3000, excessCents: 0 })
    expect(closeOutRefund(3000, 1000)).toEqual({ refundCents: 1000, excessCents: 2000 })
    expect(grantNeedsConfirmation(10001, cfg.credits.adminGrantConfirmAboveCents)).toBe(true)
    expect(grantNeedsConfirmation(10000, cfg.credits.adminGrantConfirmAboveCents)).toBe(false)
  })
})

describe('plan billing (E7)', () => {
  const tz = cfg.timezone
  it('bills the first partial week then whole weeks', () => {
    expect(firstPeriod('2026-12-02')).toEqual({ from: '2026-12-02', to: '2026-12-06' })
    expect(weekEndSunday('2026-12-06')).toBe('2026-12-06')
    expect(nextWeekPeriod(zonedToUtc('2026-12-06', '18:00'), tz)).toEqual({ from: '2026-12-07', to: '2026-12-13' })
    expect(datesBetween('2026-12-30', '2027-01-02')).toHaveLength(4)
  })

  it('builds visit starts in local time', () => {
    const starts = visitStarts([{ weekday: 1, startLocalTime: '09:00' }, { weekday: 3, startLocalTime: '17:30' }], '2026-12-07', '2026-12-13', tz)
    expect(starts.map((s) => s.toISOString())).toEqual(['2026-12-07T14:00:00.000Z', '2026-12-09T22:30:00.000Z'])
    expect(visitStarts([{ weekday: 1, startLocalTime: '09:00' }], '2026-12-07', '2026-12-07', tz, zonedToUtc('2026-12-07', '10:00'))).toEqual([])
  })

  it('enforces the minimum term and end date', () => {
    const started = zonedToUtc('2026-12-02', '00:00')
    const min = minEndAt(started, cfg)
    expect(min.toISOString()).toBe('2026-12-30T05:00:00.000Z')
    expect(planEndsAt(min, '2026-12-13', tz)).toEqual(min)
    expect(planEndsAt(min, '2027-01-03', tz).toISOString()).toBe('2027-01-04T05:00:00.000Z')
    expect(planMeetsMinimum([{ weekday: 1, startLocalTime: '09:00' }], cfg)).toBe(false)
  })

  it('retries at 24h and 48h then pauses', () => {
    const f = new Date('2026-12-06T23:00:00Z')
    expect(nextRetry(f, 1)).toEqual({ action: 'retry_at', at: new Date('2026-12-07T23:00:00Z') })
    expect(nextRetry(f, 2)).toEqual({ action: 'retry_at', at: new Date('2026-12-08T23:00:00Z') })
    expect(nextRetry(f, 3)).toEqual({ action: 'pause' })
  })

  it('knows the Sunday 18:00 window', () => {
    expect(isBillingWindow(zonedToUtc('2026-12-06', '18:10'), tz)).toBe(true)
    expect(isBillingWindow(zonedToUtc('2026-12-06', '17:59'), tz)).toBe(false)
    expect(isBillingWindow(zonedToUtc('2026-12-07', '18:10'), tz)).toBe(false)
  })
})
