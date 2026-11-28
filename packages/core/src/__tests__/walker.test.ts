import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { defaults as cfg, sizeClasses } from '@opc/config'
import { destination } from '../geo'
import { zonedToUtc } from '../time'
import type { AutoBookRule, Visit, WalkerCandidate } from '../eligibility'
import { autoBookContext, countNext7Days, countOnLocalDay, rankAutoBookWalkers } from '../autobook'
import { isPayRising, payBreakdown, recomputePostedPay } from '../walkerPay'
import { releaseQuote, standingSummary } from '../standing'
import { boardView, filterBoard, sortBoard, type BoardRow } from '../board'
import type { PayShift } from '../pay'

const H = 3_600_000
const now = zonedToUtc('2026-12-01', '08:00')
const at = (h: number) => new Date(now.getTime() + h * H)

describe('recomputePostedPay (E4)', () => {
  const shift = (over: Partial<PayShift> = {}): PayShift => ({
    start: at(73),
    durationMin: 30,
    customerPriceCents: 2500,
    dogs: [{ sizeClass: 'small', avgStars: null }],
    distanceMiles: 0,
    ...over,
  })

  it('climbs the ramp as the start nears and reports a change only when the rate moves', () => {
    const s = shift()
    let prev: { rateCentsPerHr: number; payCents: number } | null = null
    const seen: number[] = []
    for (let h = 0; h <= 72; h++) {
      const r = recomputePostedPay(prev, s, at(h), cfg)
      if (r.changed) seen.push(r.next.rateCentsPerHr)
      prev = r.next
    }
    expect(seen).toEqual([2000, 2200, 2400, 2600, 2800, 3000])
  })

  it('never lowers a stored rate and never passes the band top', () => {
    const r = recomputePostedPay({ rateCentsPerHr: 2900, payCents: 1692 }, shift(), at(0), cfg)
    expect(r.next.rateCentsPerHr).toBe(2900)
    expect(r.changed).toBe(false)
    const capped = recomputePostedPay({ rateCentsPerHr: 3500, payCents: 2042 }, shift(), at(0), cfg)
    expect(capped.next.rateCentsPerHr).toBe(3000)
  })

  it('lets the take floor win over the band', () => {
    const cheap = shift({ customerPriceCents: 1000, start: at(1) })
    const r = recomputePostedPay({ rateCentsPerHr: 2000, payCents: 1167 }, cheap, now, cfg)
    expect(r.next.takeFloorApplied).toBe(true)
    expect(r.next.rateCentsPerHr).toBe(r.computed.rateCentsPerHr)
  })

  it('property: monotonic in time and inside the band', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.constantFrom(15, 30, 60),
        fc.constantFrom(...sizeClasses),
        fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }),
        fc.double({ min: 0, max: 6, noNaN: true }),
        (startH, durationMin, size, stars, miles) => {
          const s = shift({ start: at(startH), durationMin, customerPriceCents: 4500, dogs: [{ sizeClass: size, avgStars: stars }], distanceMiles: miles })
          let prev: { rateCentsPerHr: number; payCents: number } | null = null
          for (let h = 0; h <= startH; h += 3) {
            const r = recomputePostedPay(prev, s, at(h), cfg)
            if (prev) expect(r.next.payCents).toBeGreaterThanOrEqual(prev.payCents)
            expect(r.next.rateCentsPerHr).toBeGreaterThanOrEqual(cfg.pay.bandMinCentsPerHr)
            expect(r.next.rateCentsPerHr).toBeLessThanOrEqual(cfg.pay.bandMaxCentsPerHr)
            prev = r.next
          }
        },
      ),
    )
  })
})

describe('payBreakdown (G-12)', () => {
  it('splits a locked rate into ramp base and adjustments', () => {
    const b = payBreakdown({ rateCentsPerHr: 2600, payCents: 1517, walkerMinutes: 35, start: at(30), at: now, cfg })
    expect(b).toEqual({ baseRateCentsPerHr: 2200, adjustCentsPerHr: 400, rateCentsPerHr: 2600, walkerMinutes: 35, ratePayCents: 1517, payCents: 1517, overrideCents: 0 })
  })
  it('shows an admin override as its own amount', () => {
    expect(payBreakdown({ rateCentsPerHr: 2000, payCents: 2000, walkerMinutes: 35, start: at(80), at: now, cfg }).overrideCents).toBe(833)
  })
  it('knows when pay can still rise', () => {
    expect(isPayRising(2000, at(30), now, cfg)).toBe(true)
    expect(isPayRising(3000, at(30), now, cfg)).toBe(false)
    expect(isPayRising(2800, at(1), now, cfg)).toBe(false)
  })
})

describe('releaseQuote (P-13)', () => {
  it('is free at 24 hours or more', () => expect(releaseQuote(at(24), now, false, cfg)).toMatchObject({ penalized: false, deductionCents: 0, strike: false }))
  it('costs $10 and a strike under 24 hours', () =>
    expect(releaseQuote(at(23.9), now, false, cfg)).toMatchObject({ penalized: true, deductionCents: 1000, strike: true, waiverHours: 2 }))
  it('is free inside a weather hold', () => expect(releaseQuote(at(3), now, true, cfg)).toMatchObject({ penalized: false, weatherHold: true }))
})

describe('standingSummary (W-18)', () => {
  const day = 86_400_000
  const strike = (daysAgo: number, voided = false) => ({ createdAt: new Date(now.getTime() - daysAgo * day), voidedAt: voided ? now : null })
  it('counts strikes inside 60 days that are not voided', () => {
    const s = standingSummary([strike(1), strike(10, true), strike(61)], now, cfg)
    expect(s).toMatchObject({ active: 1, threshold: 3, remaining: 2, level: 'warning', windowDays: 60 })
    expect(s.nextExpiry?.getTime()).toBe(now.getTime() - day + 60 * day)
  })
  it('flags the last strike before deactivation', () => expect(standingSummary([strike(1), strike(2)], now, cfg).level).toBe('final'))
  it('is good with no strikes and says deactivated when it is', () => {
    expect(standingSummary([], now, cfg)).toMatchObject({ level: 'good', nextExpiry: null })
    expect(standingSummary([], now, cfg, true).level).toBe('deactivated')
  })
})

describe('board filters and sort (W-03)', () => {
  const row = (id: string, h: number, over: Partial<BoardRow> = {}): BoardRow => ({
    id, serviceCode: 'walk30', start: at(h), rateCentsPerHr: 2000, payCents: 1167, distanceMiles: 1, maxSizeClass: 'medium', ...over,
  })
  const rows = [
    row('a', 30, { rateCentsPerHr: 2400, payCents: 1400, distanceMiles: 2.5 }),
    row('b', 5, { serviceCode: 'walk60', distanceMiles: null }),
    row('c', 50, { maxSizeClass: 'giant', distanceMiles: 0.4 }),
  ]
  it('sorts by soonest, pay and distance', () => {
    expect(sortBoard(rows, 'soonest').map((r) => r.id)).toEqual(['b', 'a', 'c'])
    expect(sortBoard(rows, 'pay').map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(sortBoard(rows, 'distance').map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })
  it('filters by day, service, distance and dog size', () => {
    const tz = cfg.timezone
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at(5))
    expect(filterBoard(rows, { sort: 'soonest', day }, tz).map((r) => r.id)).toEqual(['b'])
    expect(filterBoard(rows, { sort: 'soonest', service: 'walk60' }, tz).map((r) => r.id)).toEqual(['b'])
    expect(filterBoard(rows, { sort: 'soonest', maxMiles: 1 }, tz).map((r) => r.id)).toEqual(['c'])
    expect(boardView(rows, { sort: 'soonest', maxSize: 'large' }, tz).map((r) => r.id)).toEqual(['b', 'a'])
  })
})

describe('auto-book ranking (E5)', () => {
  const home = { lat: 39.7259, lng: -84.1741 }
  const start = zonedToUtc('2026-12-03', '10:00')
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '07:00', end: '19:00' }))
  const rule: AutoBookRule = {
    enabled: true, serviceCodes: ['walk30'], minRateCentsPerHr: 2000, maxDistanceMiles: 3, maxDogs: 2, maxSizeClass: 'giant',
    onlyWithinAvailability: true, earliestHoursAhead: 2, maxShiftsPerDay: 2,
  }
  const walker = (id: string, over: Partial<WalkerCandidate> = {}): WalkerCandidate => ({
    id, status: 'active', approved: true, agreementCurrent: true, trainingCurrent: true, home: destination(home, 90, 800), maxDogs: 2,
    maxSizeClass: 'giant', availability: allWeek, blockedHouseholdIds: [], claimed: [], rule, ...over,
  })
  const visit: Visit = { id: 'v', householdId: 'h', service: 'walk30', start, durationMin: 30, dogCount: 1, maxSizeClass: 'medium', home, inServiceArea: true }
  const iv = (h: number) => ({ start: new Date(start.getTime() + h * H), end: new Date(start.getTime() + h * H + 30 * 60_000) })

  it('ranks by fewest walks in the next 7 days, then lowest id, and skips the ineligible', () => {
    const shifts = { a: [iv(-4), iv(24)], b: [iv(48)], c: [], d: [iv(3), iv(5)] }
    const ctx = autoBookContext(visit, 2400, shifts, now, cfg.timezone)
    const ranked = rankAutoBookWalkers(visit, [walker('a'), walker('b'), walker('c'), walker('d'), walker('e', { rule: null })], now, cfg, ctx)
    expect(ranked.map((w) => w.id)).toEqual(['c', 'b', 'a'])
    expect(ctx.claimedOnDay.d).toBe(2)
  })

  it('counts by local day and by the next 7 days', () => {
    expect(countOnLocalDay([iv(0), iv(1), iv(30)], start, cfg.timezone)).toBe(2)
    expect(countNext7Days([iv(0), { start: new Date(now.getTime() + 8 * 86_400_000), end: now }, { start: new Date(now.getTime() - H), end: now }], now)).toBe(1)
  })
})
