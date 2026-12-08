import { describe, expect, it } from 'vitest'
import { destination } from '../geo'
import { addedTravelMinutes, gapNeeded, googleMapsRouteUrl, planDay, travelConflict, travelLeg } from '../travel'

const center = { lat: 39.7253, lng: -84.1741 }
const east = (miles: number) => destination(center, 90, miles * 1609.344)
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 10, h, m))

describe('travelLeg', () => {
  it('treats the same house as one stop', () => {
    expect(travelLeg(center, center)).toEqual({ miles: 0, minutes: 0, mode: 'same' })
  })
  it('walks to a near neighbor', () => {
    const l = travelLeg(center, east(0.1))
    expect(l.mode).toBe('walk')
    expect(l.minutes).toBeLessThanOrEqual(4)
  })
  it('drives across town with a parking allowance', () => {
    const l = travelLeg(center, east(1))
    expect(l.mode).toBe('drive')
    expect(l.miles).toBeCloseTo(1.35, 1)
    // 1.35 mi at 22 mph is ~3.7 min, plus 3 to park
    expect(l.minutes).toBe(7)
  })
})

describe('travel-aware conflicts', () => {
  const a = { start: at(14), end: at(14, 30), home: center }
  it('never goes below the flat buffer', () => {
    expect(gapNeeded(a, { start: at(15), end: at(15, 30), home: center }, 10)).toBe(10)
  })
  it('falls back to the buffer when a home is unknown', () => {
    expect(gapNeeded(a, { start: at(15), end: at(15, 30), home: null }, 10)).toBe(10)
  })
  it('blocks a back-to-back visit too far to reach', () => {
    const far = { start: at(14, 40), end: at(15, 10), home: east(3) }
    expect(travelConflict(a, far, 10)).toBe(true)
    expect(travelConflict(far, a, 10)).toBe(true)
  })
  it('allows the same gap next door', () => {
    expect(travelConflict(a, { start: at(14, 40), end: at(15, 10), home: east(0.1) }, 10)).toBe(false)
  })
  it('always blocks real overlap', () => {
    expect(travelConflict(a, { start: at(14, 15), end: at(14, 45), home: center }, 0)).toBe(true)
  })
})

describe('planDay', () => {
  const stops = [
    { id: 'b', start: at(15), durationMin: 30, home: east(1), label: 'B' },
    { id: 'a', start: at(14), durationMin: 30, home: east(0.5), label: 'A' },
  ]
  it('orders by time and works out leave-by times and totals', () => {
    const p = planDay(center, stops)
    expect(p.legs.map((l) => l.toId)).toEqual(['a', 'b'])
    expect(p.legs[0]!.from).toBe('home')
    expect(p.legs[1]!.from).toBe('a')
    expect(p.firstLeaveBy!.getTime()).toBe(at(14).getTime() - (p.legs[0]!.minutes + 5) * 60_000)
    expect(p.returnLeg).not.toBeNull()
    expect(p.totalDriveMin).toBe(p.legs[0]!.minutes + p.legs[1]!.minutes + p.returnLeg!.minutes)
    expect(p.lateCount).toBe(0)
    expect(p.homeBy!.getTime()).toBe(at(15, 30).getTime() + p.returnLeg!.minutes * 60_000)
  })
  it('flags a visit that cannot be reached on time', () => {
    const tight = [
      { id: 'x', start: at(14), durationMin: 60, home: center, label: 'X' },
      { id: 'y', start: at(15), durationMin: 30, home: east(3), label: 'Y' },
    ]
    const p = planDay(center, tight)
    expect(p.legs[1]!.late).toBe(true)
    expect(p.lateCount).toBe(1)
  })
  it('uses supplied road times', () => {
    const p = planDay(center, stops, { legTimes: () => ({ miles: 2, minutes: 9, mode: 'drive' }) })
    expect(p.totalDriveMin).toBe(27)
    expect(p.totalMiles).toBe(6)
  })
  it('handles an empty day', () => {
    const p = planDay(center, [])
    expect(p).toMatchObject({ legs: [], returnLeg: null, totalDriveMin: 0, firstLeaveBy: null, homeBy: null })
  })
})

describe('addedTravelMinutes', () => {
  it('prefers a visit near the rest of the day', () => {
    const day = [{ id: 'a', start: at(14), durationMin: 30, home: east(1), label: 'A' }]
    const near = addedTravelMinutes(center, day, { id: 'n', start: at(15), durationMin: 30, home: east(1.05), label: 'N' })
    const far = addedTravelMinutes(center, day, { id: 'f', start: at(15), durationMin: 30, home: destination(center, 270, 1609 * 1.5), label: 'F' })
    expect(near).toBeLessThan(far)
  })
})

describe('googleMapsRouteUrl', () => {
  it('needs two points', () => {
    expect(googleMapsRouteUrl([center])).toBeNull()
  })
  it('builds a driving link with waypoints', () => {
    const u = new URL(googleMapsRouteUrl([center, east(1), east(2), center])!)
    expect(u.searchParams.get('travelmode')).toBe('driving')
    expect(u.searchParams.get('waypoints')!.split('|')).toHaveLength(2)
  })
})
