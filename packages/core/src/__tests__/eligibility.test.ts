import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { destination } from '../geo'
import { zonedToUtc } from '../time'
import {
  autoBookIneligibility, availabilityCovers, bookableTimes, eligibleWalkers, intervalsConflict, isBookable, maxMatching,
  pickAutoBookWalker, walkerIneligibility, type AutoBookRule, type Visit, type WalkerCandidate,
} from '../eligibility'

const home = { lat: 39.7259, lng: -84.1741 }
const now = zonedToUtc('2026-12-01', '08:00') // Tuesday
const start = zonedToUtc('2026-12-03', '10:00') // Thursday
const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '07:00', end: '19:00' }))

const rule: AutoBookRule = {
  enabled: true, serviceCodes: ['walk30', 'walk60'], minRateCentsPerHr: 2000, maxDistanceMiles: 3, maxDogs: 2, maxSizeClass: 'giant',
  onlyWithinAvailability: true, earliestHoursAhead: 2, maxShiftsPerDay: 4,
}
const walker = (id: string, over: Partial<WalkerCandidate> = {}): WalkerCandidate => ({
  id, status: 'active', approved: true, agreementCurrent: true, trainingCurrent: true, home: destination(home, 90, 800), maxDogs: 2,
  maxSizeClass: 'giant', availability: allWeek, blockedHouseholdIds: [], claimed: [], rule, ...over,
})
const visit = (over: Partial<Visit> = {}): Visit => ({
  id: 'v-new', householdId: 'h1', service: 'walk30', start, durationMin: 30, dogCount: 1, maxSizeClass: 'medium', home, inServiceArea: true, ...over,
})

describe('walker eligibility (G1)', () => {
  it('accepts a fitting walker', () => expect(walkerIneligibility(visit(), walker('a'), now, cfg)).toBeNull())

  it.each<[string, Partial<WalkerCandidate>, string]>([
    ['inactive', { status: 'deactivated' }, 'inactive'],
    ['pending', { approved: false }, 'not_approved'],
    ['agreement', { agreementCurrent: false }, 'agreement'],
    ['training', { trainingCurrent: false }, 'training'],
    ['paused', { paused: true }, 'paused'],
    ['blocked', { blockedHouseholdIds: ['h1'] }, 'blocked'],
    ['dogs', { maxDogs: 1 }, 'dogs'],
    ['size', { maxSizeClass: 'small' }, 'size'],
    ['far', { home: destination(home, 0, 8000) }, 'too_far'],
    ['no home', { home: null }, 'too_far'],
    ['availability', { availability: [{ weekday: 4, start: '10:00', end: '10:30' }] }, 'availability'],
  ])('rejects %s', (_n, over, code) => {
    expect(walkerIneligibility(visit({ dogCount: over.maxDogs === 1 ? 2 : 1 }), walker('a', over), now, cfg)).toBe(code)
  })

  it('rejects out of area, too soon, and overlaps with the buffer', () => {
    expect(walkerIneligibility(visit({ inServiceArea: false }), walker('a'), now, cfg)).toBe('out_of_area')
    expect(walkerIneligibility(visit({ start: new Date(now.getTime() + 3_600_000) }), walker('a'), now, cfg)).toBe('too_soon')
    const claimed = [{ start: new Date(start.getTime() + 35 * 60_000), end: new Date(start.getTime() + 65 * 60_000) }]
    expect(walkerIneligibility(visit(), walker('a', { claimed }), now, cfg)).toBe('overlap')
    const later = [{ start: new Date(start.getTime() + 41 * 60_000), end: new Date(start.getTime() + 71 * 60_000) }]
    expect(walkerIneligibility(visit(), walker('a', { claimed: later }), now, cfg)).toBeNull()
  })

  it('uses defaults when the walker has no rule', () => {
    expect(walkerIneligibility(visit(), walker('a', { rule: null }), now, cfg)).toBeNull()
  })

  it('covers availability with the buffer and overnight windows', () => {
    const iv = { start, end: new Date(start.getTime() + 30 * 60_000) }
    expect(availabilityCovers([{ weekday: 4, start: '09:50', end: '10:40' }], iv, 10, cfg.timezone)).toBe(true)
    expect(availabilityCovers([{ weekday: 4, start: '09:55', end: '10:40' }], iv, 10, cfg.timezone)).toBe(false)
    const late = zonedToUtc('2026-12-03', '22:00')
    expect(availabilityCovers([{ weekday: 4, start: '20:00', end: '02:00' }], { start: late, end: new Date(late.getTime() + 1_800_000) }, 10, cfg.timezone)).toBe(true)
    expect(intervalsConflict(iv, { start: iv.end, end: new Date(iv.end.getTime() + 1) }, 0)).toBe(false)
  })
})

describe('booking guard matching', () => {
  it('computes a maximum matching', () => {
    expect(maxMatching([['a', 'b'], ['a'], ['b']]).size).toBe(2)
    expect(maxMatching([['a'], ['a', 'b']]).size).toBe(2)
    expect(maxMatching([]).size).toBe(0)
  })

  it('offers nothing with no walker', () => expect(isBookable(visit(), [], [], now, cfg)).toBe(false))

  it('does not offer one walker for two overlapping bookings', () => {
    const w = [walker('a')]
    expect(isBookable(visit(), [], w, now, cfg)).toBe(true)
    expect(isBookable(visit(), [visit({ id: 'v1' })], w, now, cfg)).toBe(false)
    expect(isBookable(visit(), [visit({ id: 'v1' })], [walker('a'), walker('b')], now, cfg)).toBe(true)
  })

  it('is a matching, not a head count', () => {
    // walker a can only take small dogs; open shift v1 (large) needs b; the new small visit can use a
    const ws = [walker('a', { maxSizeClass: 'small' }), walker('b')]
    expect(isBookable(visit({ maxSizeClass: 'small' }), [visit({ id: 'v1', maxSizeClass: 'large' })], ws, now, cfg)).toBe(true)
    // a new large visit cannot: b is used by v1, a cannot take large
    expect(isBookable(visit({ maxSizeClass: 'large' }), [visit({ id: 'v1', maxSizeClass: 'large' })], ws, now, cfg)).toBe(false)
  })

  it('ignores non-overlapping open shifts and lists bookable times', () => {
    const w = [walker('a', { availability: [{ weekday: 4, start: '08:00', end: '12:00' }] })]
    const other = visit({ id: 'v1', start: zonedToUtc('2026-12-03', '08:30') })
    const times = bookableTimes({ householdId: 'h1', service: 'walk30', durationMin: 30, dogCount: 1, maxSizeClass: 'small', home, inServiceArea: true }, '2026-12-03', [other], w, now, cfg)
    expect(times.map((t) => t.toISOString())).toEqual(['09:30', '10:00', '10:30', '11:00'].map((t) => zonedToUtc('2026-12-03', t).toISOString()))
    expect(eligibleWalkers(visit(), w, now, cfg)).toHaveLength(1)
  })
})

describe('auto-book (E5)', () => {
  const ctx = { postedRateCentsPerHr: 2200, claimedNext7Days: { a: 3, b: 1, c: 1 }, claimedOnDay: {} as Record<string, number> }

  it('picks the least busy walker, ties by lowest id', () => {
    expect(pickAutoBookWalker(visit(), [walker('a'), walker('c'), walker('b')], now, cfg, ctx)?.id).toBe('b')
  })

  it('applies the rule limits', () => {
    expect(autoBookIneligibility(visit(), walker('a', { rule: null }), now, cfg, ctx)).toBe('no_rule')
    expect(autoBookIneligibility(visit(), walker('a', { rule: { ...rule, enabled: false } }), now, cfg, ctx)).toBe('no_rule')
    expect(autoBookIneligibility(visit({ service: 'checkin15' }), walker('a'), now, cfg, ctx)).toBe('service')
    expect(autoBookIneligibility(visit(), walker('a', { rule: { ...rule, minRateCentsPerHr: 2500 } }), now, cfg, ctx)).toBe('rate')
    expect(autoBookIneligibility(visit(), walker('a'), now, cfg, { ...ctx, claimedOnDay: { a: 4 } })).toBe('max_per_day')
    const off = walker('a', { availability: [], rule: { ...rule, onlyWithinAvailability: false } })
    expect(autoBookIneligibility(visit(), off, now, cfg, ctx)).toBeNull()
    expect(pickAutoBookWalker(visit(), [], now, cfg, ctx)).toBeNull()
  })
})
