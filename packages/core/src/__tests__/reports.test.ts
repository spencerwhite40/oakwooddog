import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import {
  bucketFor,
  hoursOutBuckets,
  marginReport,
  payoutNet,
  previousPayPeriod,
  scorecardFlags,
  takePerHour,
  type MarginShift,
  type ScorecardInputs,
} from '../reports'
import { addLocalDays, zonedToUtc } from '../time'

const walks = (n: number, w: Partial<ScorecardInputs['recent'][number]> = {}) =>
  Array.from({ length: n }, () => ({ manualArrival: false, short: false, gpsComplete: true, ...w }))
const clean: ScorecardInputs = { lastRatedAvg: 4.8, lastRatedCount: 10, cancellations14d: 0, recent: walks(20) }
const codes = (i: ScorecardInputs) => scorecardFlags(i).map((f) => f.code)

describe('scorecard flags (WP-6.5)', () => {
  it('a steady walker trips nothing', () => {
    expect(codes(clean)).toEqual([])
    expect(codes({ lastRatedAvg: null, lastRatedCount: 0, cancellations14d: 0, recent: [] })).toEqual([])
  })
  it('average rating under 4.0 over the last 10 walks', () => {
    expect(codes({ ...clean, lastRatedAvg: 3.9 })).toEqual(['low_rating'])
    expect(codes({ ...clean, lastRatedAvg: 4.0 })).toEqual([])
  })
  it('two cancellations in 14 days', () => {
    expect(codes({ ...clean, cancellations14d: 2 })).toEqual(['cancellations'])
    expect(codes({ ...clean, cancellations14d: 1 })).toEqual([])
  })
  it('manual arrivals on more than 20% of walks', () => {
    expect(codes({ ...clean, recent: [...walks(5, { manualArrival: true }), ...walks(15)] })).toEqual(['manual_arrivals'])
    expect(codes({ ...clean, recent: [...walks(4, { manualArrival: true }), ...walks(16)] })).toEqual([])
  })
  it('a walk under 80% of its time in the last 10', () => {
    expect(codes({ ...clean, recent: [...walks(9), ...walks(1, { short: true }), ...walks(10)] })).toEqual(['short_walks'])
    // The 11th walk back is outside the window.
    expect(codes({ ...clean, recent: [...walks(10), ...walks(1, { short: true }), ...walks(9)] })).toEqual([])
  })
  it('GPS complete on under 90% of walks', () => {
    expect(codes({ ...clean, recent: [...walks(3, { gpsComplete: false }), ...walks(17)] })).toEqual(['gps_gaps'])
    expect(codes({ ...clean, recent: [...walks(2, { gpsComplete: false }), ...walks(18)] })).toEqual([])
  })
})

describe('margin dashboard (WP-6.6): 30 sample walks against a hand calculation', () => {
  // Walk i starts at noon i days before the as-of date. Services rotate walk30, walk60, checkin15 and
  // hours out at claim rotate 80, 50, 30, 15, 8, 3, 1. Prices and pay are the default one-off figures.
  const asOfLocal = '2026-03-31'
  const asOf = zonedToUtc(asOfLocal, '18:00')
  const svc = [
    { service: 'walk30', priceCents: 2800, payCents: 1167, walkerMinutes: 35 },
    { service: 'walk60', priceCents: 4500, payCents: 2167, walkerMinutes: 65 },
    { service: 'checkin15', priceCents: 2000, payCents: 700, walkerMinutes: 20 },
  ]
  const hoursOut = [80, 50, 30, 15, 8, 3, 1]
  const rows: MarginShift[] = Array.from({ length: 30 }, (_, i) => {
    const start = zonedToUtc(addLocalDays(asOfLocal, -i), '12:00')
    return {
      id: `s${i}`,
      ...svc[i % 3]!,
      start,
      claimedAt: new Date(start.getTime() - hoursOut[i % 7]! * 3_600_000),
      lockedRateCentsPerHr: 2000 + (i % 7) * 200,
      takeFloorApplied: false,
    }
  })
  const r = marginReport(rows, asOf, cfg)

  it('per walk: take and take per walker-hour', () => {
    // walk30: 2800 - 1167 = 1633 over 35 minutes = 2799.43 -> 2799
    expect(r.shifts[0]).toMatchObject({ takeCents: 1633, takePerHourCents: 2799 })
    // walk60: 2333 over 65 minutes = 2153.54 -> 2154
    expect(r.shifts[1]).toMatchObject({ takeCents: 2333, takePerHourCents: 2154 })
    // checkin15: 1300 over 20 minutes = 3900
    expect(r.shifts[2]).toMatchObject({ takeCents: 1300, takePerHourCents: 3900 })
    expect(r.belowTarget).toBe(0)
    expect(r.belowFloor).toBe(0)
  })

  it('totals: revenue 930.00, pay 403.40, take 526.60 over 20 hours = 26.33 an hour', () => {
    expect(r.total).toMatchObject({ shifts: 30, revenueCents: 93000, payCents: 40340, takeCents: 52660, hours: 20, takePerHourCents: 2633 })
  })

  it('rolling 7 days: 3 walk30, 2 walk60, 2 checkin15 = 121.65 over 275 minutes = 26.54', () => {
    expect(r.rolling7).toMatchObject({ shifts: 7, revenueCents: 21400, payCents: 9235, takeCents: 12165, takePerHourCents: 2654 })
  })

  it('rolling 28 days: 10, 9 and 9 walks = 490.27 over 1115 minutes = 26.38', () => {
    expect(r.rolling28).toMatchObject({ shifts: 28, revenueCents: 86500, payCents: 37473, takeCents: 49027, takePerHourCents: 2638 })
  })

  it('by service', () => {
    expect(r.byService.map((g) => [g.key, g.shifts, g.takeCents, g.takePerHourCents])).toEqual([
      ['checkin15', 10, 13000, 3900],
      ['walk30', 10, 16330, 2799],
      ['walk60', 10, 23330, 2154],
    ])
  })

  it('share of walks claimed by hours out, and the ramp rate locked in each bucket', () => {
    expect(hoursOutBuckets(cfg)).toEqual(['72+', '48 to 72', '24 to 48', '12 to 24', '6 to 12', '2 to 6', 'under 2'])
    expect(r.byBucket.map((b) => [b.key, b.shifts])).toEqual([
      ['72+', 5],
      ['48 to 72', 5],
      ['24 to 48', 4],
      ['12 to 24', 4],
      ['6 to 12', 4],
      ['2 to 6', 4],
      ['under 2', 4],
    ])
    expect(r.byBucket[0]!.share).toBeCloseTo(5 / 30)
    expect(r.byBucket[0]!.avgLockedRateCentsPerHr).toBe(2000)
    expect(r.byBucket[6]!.avgLockedRateCentsPerHr).toBe(3200)
  })

  it('weekly revenue, pay and take add up to the totals', () => {
    expect(r.byWeek.reduce((s, w) => s + w.takeCents, 0)).toBe(52660)
    expect(r.byWeek.reduce((s, w) => s + w.revenueCents, 0)).toBe(93000)
    expect(r.byWeek.every((w) => w.revenueCents - w.payCents === w.takeCents)).toBe(true)
  })

  it('flags walks under the target and the floor', () => {
    const low = marginReport(
      [{ id: 'x', service: 'walk30', start: asOf, claimedAt: null, priceCents: 2800, payCents: 2600, walkerMinutes: 35, lockedRateCentsPerHr: null, takeFloorApplied: true }],
      asOf,
      cfg,
    )
    expect(low.shifts[0]).toMatchObject({ takeCents: 200, takePerHourCents: 343, belowTarget: true, belowFloor: true, bucket: 'not claimed' })
    expect(low.byBucket.at(-1)).toMatchObject({ key: 'not claimed', shifts: 1, avgLockedRateCentsPerHr: null })
    expect(marginReport([], asOf, cfg).total.takePerHourCents).toBeNull()
  })
})

describe('payout arithmetic (WP-6.2)', () => {
  it('nets deductions and carries a negative week', () => {
    expect(payoutNet(5000, 1000, 0)).toEqual({ netCents: 4000, carryOutCents: 0 })
    expect(payoutNet(1000, 2500, 0)).toEqual({ netCents: 0, carryOutCents: -1500 })
    expect(payoutNet(4000, 0, -1500)).toEqual({ netCents: 2500, carryOutCents: 0 })
  })
  it('the period is the Monday to Sunday before this week', () => {
    // Monday 13 April 2026, 09:00 in Oakwood
    expect(previousPayPeriod(zonedToUtc('2026-04-13', '09:00'))).toEqual({ start: '2026-04-06', end: '2026-04-12' })
    // Sunday 12 April 2026, late evening: still the week before
    expect(previousPayPeriod(zonedToUtc('2026-04-12', '23:30'))).toEqual({ start: '2026-03-30', end: '2026-04-05' })
  })
  it('take per hour rounds half up and needs hours', () => {
    expect(takePerHour(1500, 60)).toBe(1500)
    expect(takePerHour(1, 120)).toBe(1)
    expect(takePerHour(100, 0)).toBeNull()
    expect(bucketFor(100, cfg)).toBe('72+')
    expect(bucketFor(0.5, cfg)).toBe('under 2')
  })
})
