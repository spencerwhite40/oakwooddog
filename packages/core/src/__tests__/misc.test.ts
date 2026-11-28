import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { activeStrikeCount, isNoShow, qualifiesForReclaimWaiver, releasePenalty, shouldDeactivate, strikeExpiry } from '../penalties'
import { canTransition, isTerminal, nextState, shiftStates } from '../shiftMachine'
import { buildRoutes, fakeDirections, waypointsFor } from '../routes'
import { haversineMeters } from '../geo'
import { notifications, renderNotification, smsAllowed } from '../notifyText'
import * as schemas from '../schemas'

const start = new Date('2026-12-10T15:00:00Z')
const before = (h: number) => new Date(start.getTime() - h * 3_600_000)

describe('penalties (E6)', () => {
  it('charges late releases only', () => {
    expect(releasePenalty(start, before(24), 'walker', cfg)).toEqual({ deductionCents: 0, strike: null })
    expect(releasePenalty(start, before(23.9), 'walker', cfg)).toEqual({ deductionCents: 1000, strike: 'late_cancel' })
    expect(releasePenalty(start, before(1), 'dog_count_changed', cfg)).toEqual({ deductionCents: 0, strike: null })
    expect(releasePenalty(start, before(1), 'weather_hold', cfg).strike).toBeNull()
  })

  it('waives when reclaimed 2+ hours before', () => {
    expect(qualifiesForReclaimWaiver(start, before(2), cfg)).toBe(true)
    expect(qualifiesForReclaimWaiver(start, before(1.9), cfg)).toBe(false)
  })

  it('detects no-shows after the grace', () => {
    expect(isNoShow(start, null, new Date(start.getTime() + 15 * 60_000), cfg)).toBe(false)
    expect(isNoShow(start, null, new Date(start.getTime() + 16 * 60_000), cfg)).toBe(true)
    expect(isNoShow(start, start, new Date(start.getTime() + 60 * 60_000), cfg)).toBe(false)
  })

  it('counts active strikes in a rolling 60 days', () => {
    const now = new Date('2026-12-31T00:00:00Z')
    const d = (days: number) => new Date(now.getTime() - days * 86_400_000)
    const strikes = [{ createdAt: d(10), voidedAt: null }, { createdAt: d(59), voidedAt: null }, { createdAt: d(61), voidedAt: null }, { createdAt: d(5), voidedAt: d(1) }]
    expect(activeStrikeCount(strikes, now, cfg)).toBe(2)
    expect(shouldDeactivate(strikes, now, cfg)).toBe(false)
    expect(shouldDeactivate([...strikes, { createdAt: d(1), voidedAt: null }], now, cfg)).toBe(true)
    expect(strikeExpiry(now, cfg).toISOString()).toBe('2027-03-01T00:00:00.000Z')
  })
})

describe('shift state machine', () => {
  it('allows only the listed transitions', () => {
    expect(nextState('open', 'claim')).toBe('claimed')
    expect(nextState('claimed', 'claim')).toBeNull()
    expect(nextState('dropping_off', 'dropoff')).toBe('complete')
    expect(canTransition('walking', 'cancel')).toBe(false)
    expect(canTransition('claimed', 'no_show')).toBe(true)
    expect(shiftStates.filter(isTerminal)).toEqual(['complete', 'cancelled', 'no_show'])
  })
})

describe('routes (E8)', () => {
  const home = { lat: 39.7259, lng: -84.1741 }
  it('places waypoints about 0.2 miles out at ±35°', () => {
    const [a, b] = waypointsFor(home, 0, 322)
    expect(haversineMeters(home, a)).toBeCloseTo(322, 0)
    expect(haversineMeters(home, b)).toBeCloseTo(322, 0)
  })

  it('builds 3 routes in range', async () => {
    const routes = await buildRoutes(home, cfg, fakeDirections())
    expect(routes).toHaveLength(3)
    for (const r of routes) {
      expect(r.distanceM).toBeGreaterThanOrEqual(1609)
      expect(r.distanceM).toBeLessThanOrEqual(2414)
    }
    expect(routes.map((r) => r.optionIndex)).toEqual([0, 1, 2])
  })

  it('keeps the closest after retries and offsets bearings when routes repeat', async () => {
    let calls = 0
    const constant = async () => {
      calls++
      return { distanceM: 5000, durationS: 3000, polyline: 'same' }
    }
    const routes = await buildRoutes(home, cfg, constant)
    expect(routes).toHaveLength(1)
    expect(calls).toBe(30)
    expect(await buildRoutes(home, cfg, async () => null)).toEqual([])
  })
})

describe('notifications (J)', () => {
  it('renders the catalog copy', () => {
    expect(renderNotification('walker_confirmed', { firstName: 'Maya', dog: 'Biscuit', day: 'Tuesday', time: '4:30 p.m.' }).body).toBe(
      'Maya will walk Biscuit on Tuesday at 4:30 p.m.',
    )
    expect(renderNotification('new_matching_shift', { time: '4:30 p.m.', service: '30-minute walk', hourlyCents: 2400 }).body).toBe(
      'New shift: 4:30 p.m., 30-minute walk, $24/hr.',
    )
    expect(renderNotification('payout_sent', { amountCents: 12350 }).body).toBe('Your payout of $123.50 is on its way.')
    expect(renderNotification('walk_started', { dog: 'biscuit' }).body).toBe("Biscuit's walk has started. Follow along.")
    expect(smsAllowed('walker_arrived')).toBe(true)
    expect(smsAllowed('walk_started')).toBe(false)
    for (const k of Object.keys(notifications) as (keyof typeof notifications)[]) {
      expect(typeof renderNotification(k, {}).body).toBe('string')
    }
  })
})

describe('schemas', () => {
  it('validates the meet-and-greet form', () => {
    const r = schemas.meetGreetRequest.safeParse({ name: 'Jo', email: 'JO@Example.com ', phone: '(937) 555-0142', address: '1 Main', dogsText: 'Biscuit', preferredTimes: 'evenings' })
    expect(r.success && r.data.email).toBe('jo@example.com')
    expect(r.success && r.data.phone).toBe('9375550142')
    expect(schemas.meetGreetRequest.safeParse({ name: '', email: 'x' }).success).toBe(false)
  })

  it('requires bite details and ordered availability', () => {
    expect(schemas.availabilityWindow.safeParse({ weekday: 1, start: '10:00', end: '09:00' }).success).toBe(false)
    expect(schemas.availabilityWindow.safeParse({ weekday: 1, start: '09:00', end: '10:00' }).success).toBe(true)
  })
})
