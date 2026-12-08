import { describe, expect, it } from 'vitest'
import { encodePolyline, staticMapUrl, thinRoute } from '@/components/walks/RouteMap'

describe('route map with a Mapbox public token', () => {
  it('encodes a route the way Google and Mapbox read it', () => {
    // The worked example from Google's encoded polyline documentation.
    expect(
      encodePolyline([
        { lat: 38.5, lng: -120.2 },
        { lat: 40.7, lng: -120.95 },
        { lat: 43.252, lng: -126.453 },
      ]),
    ).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@')
  })

  it('keeps a long walk short enough for an image address, with both ends', () => {
    const pts = Array.from({ length: 1000 }, (_, i) => ({ lat: 39.72 + i * 1e-5, lng: -84.17 }))
    const thin = thinRoute(pts, 120)
    expect(thin).toHaveLength(120)
    expect(thin[0]).toEqual(pts[0])
    expect(thin.at(-1)).toEqual(pts.at(-1))
    const url = staticMapUrl('pk.test', pts, { lat: 39.72, lng: -84.17 }, pts.at(-1))
    expect(url.length).toBeLessThan(8000)
    expect(url).toMatch(/^https:\/\/api\.mapbox\.com\/styles\/v1\/mapbox\/light-v11\/static\/path-4/)
    expect(url).toContain('pin-s-home+1b2a4a(-84.17000,39.72000)')
    expect(url).toContain('access_token=pk.test')
  })

  it('draws just the pins before there is a line', () => {
    const url = staticMapUrl('pk.test', [], { lat: 39.72, lng: -84.17 }, { lat: 39.721, lng: -84.171 })
    expect(url).not.toContain('path-')
    expect(url).toContain('pin-l-dog-park')
  })
})
