import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { destination, haversineMeters, milesBetween, pathMeters, runGeofence, serverArrivalOk, shouldSample, type Reading } from '../geo'

const home = { lat: 39.7259, lng: -84.1741 } // central Oakwood, Ohio
let t0 = new Date('2026-12-01T15:00:00Z').getTime()
const at = (bearing: number, meters: number, accuracyM = 8): Reading => {
  t0 += 10_000
  return { ...destination(home, bearing, meters), accuracyM, at: new Date(t0) }
}
const events = (rs: Reading[]) => runGeofence(home, rs, cfg).map((e) => e.event)

describe('geo math', () => {
  it('measures distance', () => {
    const p = destination(home, 90, 1000)
    expect(haversineMeters(home, p)).toBeCloseTo(1000, 0)
    expect(milesBetween(home, destination(home, 0, 1609.344))).toBeCloseTo(1, 3)
    expect(pathMeters([home, p, home])).toBeCloseTo(2000, 0)
    expect(pathMeters([home])).toBe(0)
  })
})

describe('geofence', () => {
  it('runs a normal walk', () => {
    const path = [at(0, 400), at(0, 200), at(0, 40), at(0, 30), at(0, 20), at(0, 150), at(0, 300), at(0, 800), at(0, 120), at(0, 30), at(0, 10)]
    expect(events(path)).toEqual(['arrived', 'walk_started', 'returned'])
  })

  it('needs two consecutive good readings', () => {
    expect(events([at(0, 300), at(0, 20), at(0, 300), at(0, 20)])).toEqual([])
  })

  it('ignores poor-accuracy readings', () => {
    expect(events([at(0, 20, 80), at(0, 20, 80), at(0, 20, 80)])).toEqual([])
    expect(events([at(0, 20), at(0, 20, 80), at(0, 20)])).toEqual([])
  })

  it('treats circling back as the same walk', () => {
    const path = [at(0, 20), at(0, 20), at(0, 200), at(0, 200), at(90, 80), at(90, 70), at(180, 400), at(180, 30), at(180, 20)]
    expect(events(path)).toEqual(['arrived', 'walk_started', 'returned'])
  })

  it('never starts when the walker never leaves', () => {
    expect(events([at(0, 20), at(0, 20), at(0, 60), at(0, 90), at(0, 40)])).toEqual(['arrived'])
  })

  it('survives a dropped signal', () => {
    const path = [at(0, 20), at(0, 25), at(0, 300), at(0, 400)]
    t0 += 600_000
    path.push(at(0, 900), at(0, 30), at(0, 30), at(0, 30))
    expect(events(path)).toEqual(['arrived', 'walk_started', 'returned'])
  })

  it('checks the server tolerance and sampling', () => {
    expect(serverArrivalOk(home, destination(home, 0, 90), cfg)).toBe(true)
    expect(serverArrivalOk(home, destination(home, 0, 120), cfg)).toBe(false)
    const a = at(0, 0)
    expect(shouldSample(null, a, cfg)).toBe(true)
    expect(shouldSample(a, { ...a, at: new Date(a.at.getTime() + 3000) }, cfg)).toBe(false)
    expect(shouldSample(a, { ...a, ...destination(home, 0, 15), at: new Date(a.at.getTime() + 3000) }, cfg)).toBe(true)
    expect(shouldSample(a, { ...a, at: new Date(a.at.getTime() + 10_000) }, cfg)).toBe(true)
  })
})
