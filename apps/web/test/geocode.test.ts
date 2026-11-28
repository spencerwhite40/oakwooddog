import { describe, expect, it } from 'vitest'
import { defaults } from '@opc/config'
import { resetEnv } from '@/lib/env'
import { classify, geocode } from '@/lib/geocode'
import { OAKWOOD_CENTER } from '@/lib/config'

describe('service area', () => {
  it('classifies by distance from the service center', () => {
    expect(classify({ ...OAKWOOD_CENTER, label: 'x' }, defaults)).toMatchObject({ inServiceArea: true, oakwoodResident: true, distanceMiles: 0 })
    const far = classify({ lat: OAKWOOD_CENTER.lat + 0.05, lng: OAKWOOD_CENTER.lng, label: 'x' }, defaults)
    expect(far.inServiceArea).toBe(false)
    expect(far.distanceMiles).toBeCloseTo(3.45, 1)
    expect(classify(null, defaults)).toMatchObject({ located: false, inServiceArea: null })
  })

  it('reads Mapbox coordinates and fails soft', async () => {
    process.env.MAPBOX_TOKEN = 'pk.test'
    resetEnv()
    const ok = (async () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [-84.17, 39.72] }, properties: { full_address: 'A' } }] }))) as unknown as typeof fetch
    expect(await geocode('1 Oak', defaults, ok)).toEqual({ lat: 39.72, lng: -84.17, label: 'A' })
    const bad = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch
    expect(await geocode('1 Oak', defaults, bad)).toBeNull()
    delete process.env.MAPBOX_TOKEN
    resetEnv()
    expect(await geocode('1 Oak', defaults, ok)).toBeNull()
  })
})
