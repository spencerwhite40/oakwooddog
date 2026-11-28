import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { destination } from '../geo'
import { buildRoutes, fakeDirections, type Directions } from '../routes'
import { boundsOf, describeRoute, parsePolyline, routeInRange, routeName, toPolyline } from '../walkRoutes'
import {
  DOG_RATING_TAGS,
  dropoffBody,
  halfwayErrors,
  idempotencyKey,
  pointsBody,
  routeBody,
  wrapUpErrors,
  boardQuery,
} from '../walkerApi'

const center = { lat: 39.7231, lng: -84.1741 }

describe('route loops (WP-4.4)', () => {
  it('ten addresses each get three loops between 1609 m and 2414 m, or the closest found', async () => {
    const addresses = Array.from({ length: 10 }, (_, i) => destination(center, i * 36, 150 + i * 90))
    for (const [i, home] of addresses.entries()) {
      // Vary the road factor so some homes need the radius retries.
      const dirs = fakeDirections(1.15 + (i % 4) * 0.15)
      const options = await buildRoutes(home, cfg, dirs)
      expect(options).toHaveLength(3)
      for (const o of options) expect(routeInRange(o.distanceM, cfg)).toBe(true)
      expect(new Set(options.map((o) => o.polyline)).size).toBe(3)
      expect(options.map((o) => o.optionIndex)).toEqual([0, 1, 2])
    }
  })

  it('keeps the closest option when no loop lands in range', async () => {
    // A street grid that always comes back far too long.
    const long: Directions = async (coords) => ({ distanceM: 9000, durationS: 7000, polyline: toPolyline(coords) })
    const options = await buildRoutes(center, cfg, long)
    expect(options.length).toBeGreaterThan(0)
    for (const o of options) expect(routeInRange(o.distanceM, cfg)).toBe(false)
  })

  it('reads, writes and describes polylines', () => {
    const pts = [center, destination(center, 90, 500), center]
    const line = toPolyline(pts)
    const back = parsePolyline(line)
    expect(back).toHaveLength(3)
    expect(back[1]!.lat).toBeCloseTo(pts[1]!.lat, 4)
    expect(parsePolyline('39.1,-84.2;junk;95,1;39.2,-84.3')).toEqual([
      { lat: 39.1, lng: -84.2 },
      { lat: 39.2, lng: -84.3 },
    ])
    expect(parsePolyline(null)).toEqual([])
    expect(describeRoute(1931, 1500)).toBe('1.2 mi, about 25 min')
    expect(describeRoute(10, 5)).toBe('0 mi, about 1 min')
    expect(routeName(0)).toBe('Loop 1')
    const b = boundsOf(back)!
    expect(b.center.lat).toBeCloseTo(center.lat, 3)
    expect(b.lngDelta).toBeGreaterThan(0.004)
    expect(boundsOf([])).toBeNull()
  })
})

describe('walker API inputs', () => {
  it('halfway needs a photo and a note', () => {
    expect(halfwayErrors({ photoPath: null, note: ' ' })).toEqual({ photo: 'Take a photo of the walk', note: 'Add a short note for the owner' })
    expect(halfwayErrors({ photoPath: 's/p.jpg', note: 'Good boy' })).toEqual({})
  })

  it('each wrap-up field blocks submission when empty', () => {
    const dogs = ['d1', 'd2']
    const full = {
      photoPath: 's/p.jpg',
      note: 'All done',
      ratings: [
        { dogId: 'd1', stars: 5, tags: ['calm'], note: 'Easy' },
        { dogId: 'd2', stars: 3, tags: [], note: 'Pulls at squirrels' },
      ],
    }
    expect(wrapUpErrors(full, dogs)).toEqual({})
    expect(Object.keys(wrapUpErrors({ ...full, photoPath: null }, dogs))).toEqual(['photo'])
    expect(Object.keys(wrapUpErrors({ ...full, note: '' }, dogs))).toEqual(['note'])
    expect(Object.keys(wrapUpErrors({ ...full, ratings: [full.ratings[0]!, { ...full.ratings[1]!, stars: 0 }] }, dogs))).toEqual(['stars.d2'])
    expect(Object.keys(wrapUpErrors({ ...full, ratings: [full.ratings[0]!, { ...full.ratings[1]!, note: ' ' }] }, dogs))).toEqual(['note.d2'])
    expect(Object.keys(wrapUpErrors({ ...full, ratings: [full.ratings[0]!] }, dogs))).toEqual(['stars.d2', 'note.d2'])
  })

  it('validates bodies on the server the same way', () => {
    const dog = '00000000-0000-4000-8000-000000000001'
    expect(dropoffBody.safeParse({ photoPath: 'a', note: 'b', ratings: [{ dogId: dog, stars: 4, note: 'x', tags: ['pulls'] }] }).success).toBe(true)
    expect(dropoffBody.safeParse({ photoPath: 'a', note: 'b', ratings: [{ dogId: dog, stars: 6, note: 'x' }] }).success).toBe(false)
    expect(dropoffBody.safeParse({ photoPath: 'a', note: 'b', ratings: [{ dogId: dog, stars: 4, note: 'x', tags: ['bitey'] }] }).success).toBe(false)
    expect(dropoffBody.safeParse({ photoPath: 'a', note: 'b', ratings: [] }).success).toBe(false)
    expect(DOG_RATING_TAGS).toContain('treat motivated')
    expect(pointsBody.safeParse({ points: [] }).success).toBe(false)
    expect(pointsBody.safeParse({ points: [{ lat: 39, lng: -84, accuracy_m: 5, recorded_at: new Date().toISOString() }] }).success).toBe(true)
    expect(routeBody.safeParse({ own: true }).success).toBe(true)
    expect(routeBody.safeParse({ routeOptionId: dog }).success).toBe(true)
    expect(routeBody.safeParse({}).success).toBe(false)
    expect(idempotencyKey.safeParse('abc').success).toBe(false)
    expect(idempotencyKey.safeParse('k_0123456789').success).toBe(true)
    expect(boardQuery.parse({ sort: 'nonsense', miles: 'x' })).toEqual({ sort: 'soonest', miles: undefined, day: undefined, service: undefined, size: undefined, favorites: undefined })
  })
})
