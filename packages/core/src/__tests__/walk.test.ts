import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { destination, type Reading } from '../geo'
import {
  bufferReading,
  emptyBuffer,
  finishWalk,
  formatTimer,
  halfwayDueAt,
  halfwayStatus,
  manualStep,
  markHalfwayDone,
  newWalk,
  ownerWait,
  recordsLocation,
  runWalk,
  shiftTimer,
  stepWalk,
  takeBatch,
  walkFromShift,
  walkStage,
  type WalkEvent,
  type WalkMachine,
} from '../walk'

// WP-4.6 fixtures. Each simulated path gives an exact event sequence. Readings are 10 seconds apart
// unless a test opens a gap; accuracy is 8 m unless given.
const home = { lat: 39.7181, lng: -84.1766 }
const T0 = new Date('2026-12-01T15:00:00Z').getTime()

function path() {
  let t = T0
  const rs: Reading[] = []
  const api = {
    at(bearing: number, meters: number, accuracyM = 8) {
      t += 10_000
      rs.push({ ...destination(home, bearing, meters), accuracyM, at: new Date(t) })
      return api
    },
    gap(seconds: number) {
      t += seconds * 1000
      return api
    },
    /** n readings at the same spot */
    stay(n: number, bearing: number, meters: number, accuracyM = 8) {
      for (let i = 0; i < n; i++) api.at(bearing, meters, accuracyM)
      return api
    },
    readings: rs,
    now: () => new Date(t),
  }
  return api
}
const kinds = (es: WalkEvent[]) => es.map((e) => e.type)
const run30 = (rs: Reading[], halfwayDoneAt?: Date) => runWalk(newWalk(30), home, rs, cfg, { halfwayDoneAt })

describe('geofence state machine (WP-4.6 fixtures)', () => {
  it('normal loop: arrive, start, halfway done on the way, return', () => {
    const p = path().at(0, 500).at(0, 200).at(0, 40).at(0, 20)
    p.stay(3, 0, 20).at(90, 150).stay(85, 90, 600) // about 15 minutes out
    const halfway = p.now()
    p.stay(80, 180, 500).at(180, 40).at(180, 10)
    const out = run30(p.readings, halfway)
    expect(kinds(out.events)).toEqual(['arrived', 'walk_started', 'returned'])
    expect(out.events.every((e) => !('manual' in e) || e.manual === false)).toBe(true)
    expect(out.machine.phase).toBe('returned')
  })

  it('circle back to the house before the halfway point is the same walk', () => {
    const p = path().stay(2, 0, 20).at(0, 300).stay(20, 0, 400)
    p.at(0, 30).at(0, 20).at(0, 15) // back at the door after about 4 minutes
    p.stay(5, 270, 300).stay(80, 270, 700)
    const halfway = p.now()
    p.stay(60, 270, 400).at(270, 30).at(270, 20)
    const out = run30(p.readings, halfway)
    expect(kinds(out.events)).toEqual(['arrived', 'walk_started', 'returned'])
  })

  it('a walk that never leaves 100 m only arrives', () => {
    const p = path().stay(2, 0, 20).stay(40, 0, 60).stay(40, 90, 95).stay(5, 0, 30)
    const out = run30(p.readings, new Date(T0 + 60_000))
    expect(kinds(out.events)).toEqual(['arrived'])
    expect(out.machine.phase).toBe('arrived')
  })

  it('a 60-second signal dropout keeps the walk going and breaks a streak across the gap', () => {
    const p = path().stay(2, 0, 20).at(0, 200).stay(30, 0, 600).gap(60).stay(70, 0, 600)
    const halfway = p.now()
    p.stay(30, 0, 300).at(0, 30).gap(60).at(0, 20)
    // The two in-zone readings are a minute apart, so they are not consecutive: no return yet.
    expect(kinds(run30(p.readings, halfway).events)).toEqual(['arrived', 'walk_started'])
    p.at(0, 15)
    expect(kinds(run30(p.readings, halfway).events)).toEqual(['arrived', 'walk_started', 'returned'])
  })

  it('a noisy low-accuracy burst triggers nothing on its own', () => {
    const p = path().stay(6, 0, 10, 80) // poor readings at the door
    expect(run30(p.readings).events).toEqual([])
    p.at(0, 20).at(0, 400, 120).at(0, 20) // a poor reading between two good ones breaks the streak
    expect(run30(p.readings).events).toEqual([])
    p.at(0, 20)
    p.stay(4, 0, 900, 200) // poor far readings do not start the walk
    expect(kinds(run30(p.readings).events)).toEqual(['arrived'])
    p.at(0, 150)
    expect(kinds(run30(p.readings).events)).toEqual(['arrived', 'walk_started'])
  })

  it('a walker who leaves before arriving causes nothing and records nothing', () => {
    const p = path().at(0, 800).at(0, 300).at(0, 120).at(0, 70).at(0, 200).stay(20, 0, 900)
    const out = run30(p.readings)
    expect(out.events).toEqual([])
    expect(out.machine.phase).toBe('approaching')
    let buf = emptyBuffer
    for (const r of p.readings) buf = bufferReading(buf, r, out.machine.phase, cfg)
    expect(buf.points).toEqual([])
  })

  it('back at the house with the halfway update due prompts it once, then returns after it is sent', () => {
    const p = path().stay(2, 0, 20).at(0, 300).stay(100, 0, 800) // past the 15-minute midpoint
    p.at(0, 30).at(0, 20).stay(5, 0, 15)
    let out = run30(p.readings)
    expect(kinds(out.events)).toEqual(['arrived', 'walk_started', 'halfway_needed'])
    expect(out.machine.phase).toBe('walking')
    const m = markHalfwayDone(out.machine)
    let ev: WalkEvent | null = null
    let cur: WalkMachine = m
    for (const r of [p.at(0, 10).readings.at(-1)!, p.at(0, 10).readings.at(-1)!]) {
      const s = stepWalk(cur, home, r, cfg)
      cur = s.machine
      ev = s.event ?? ev
    }
    expect(ev?.type).toBe('returned')
    // Leaving after the return is still the same walk: nothing more happens.
    out = runWalk(cur, home, path().stay(5, 0, 400).stay(3, 0, 10).readings, cfg)
    expect(out.events).toEqual([])
    expect(out.machine.phase).toBe('returned')
  })

  it('prompts again after the walker leaves the zone and comes back', () => {
    const p = path().stay(2, 0, 20).at(0, 300).stay(100, 0, 800).at(0, 30).at(0, 20).stay(3, 0, 300).at(0, 30).at(0, 20)
    expect(kinds(run30(p.readings).events)).toEqual(['arrived', 'walk_started', 'halfway_needed', 'halfway_needed'])
  })

  it('manual buttons move the same machine and are flagged', () => {
    const at = new Date(T0)
    const a = manualStep(newWalk(30), 'arrive', at)!
    expect(a.event).toEqual({ type: 'arrived', at, manual: true })
    expect(manualStep(a.machine, 'arrive', at)).toBeNull()
    const s = manualStep(a.machine, 'start', at)!
    expect(s.event).toMatchObject({ type: 'walk_started', manual: true })
    expect(s.machine.walkStartedAt).toBe(T0)
    expect(manualStep(s.machine, 'return', at)).toBeNull() // halfway first
    const r = manualStep(markHalfwayDone(s.machine), 'return', at)!
    expect(r.event).toMatchObject({ type: 'returned', manual: true })
    expect(finishWalk(r.machine).phase).toBe('done')
    expect(stepWalk(finishWalk(r.machine), home, { ...home, accuracyM: 5, at }, cfg).event).toBeNull()
  })

  it('rebuilds from the server state after a restart', () => {
    const started = new Date(T0)
    expect(walkFromShift({ state: 'claimed', durationMin: 30, walkStartedAt: null, halfwayDoneAt: null }).phase).toBe('approaching')
    expect(walkFromShift({ state: 'arrived', durationMin: 30, walkStartedAt: null, halfwayDoneAt: null }).phase).toBe('arrived')
    const w = walkFromShift({ state: 'walking', durationMin: 30, walkStartedAt: started, halfwayDoneAt: started })
    expect(w).toMatchObject({ phase: 'walking', walkStartedAt: T0, halfwayDone: true })
    expect(walkFromShift({ state: 'dropping_off', durationMin: 30, walkStartedAt: started, halfwayDoneAt: started }).phase).toBe('returned')
    expect(walkFromShift({ state: 'complete', durationMin: 30, walkStartedAt: started, halfwayDoneAt: started }).phase).toBe('done')
  })
})

describe('location buffer', () => {
  it('records from arrival only, every 10 seconds or 10 m, and batches up to 500', () => {
    expect(recordsLocation('approaching')).toBe(false)
    expect(recordsLocation('arrived')).toBe(true)
    expect(recordsLocation('returned')).toBe(true)
    expect(recordsLocation('done')).toBe(false)
    const r = (s: number, m: number, acc = 8): Reading => ({ ...destination(home, 0, m), accuracyM: acc, at: new Date(T0 + s * 1000) })
    let b = emptyBuffer
    b = bufferReading(b, r(0, 0), 'approaching', cfg)
    expect(b.points).toHaveLength(0)
    b = bufferReading(b, r(0, 0), 'walking', cfg)
    b = bufferReading(b, r(3, 2), 'walking', cfg) // too soon and too close
    b = bufferReading(b, r(4, 30), 'walking', cfg) // moved 30 m
    b = bufferReading(b, r(16, 30), 'walking', cfg) // 12 seconds later
    b = bufferReading(b, r(30, 30, 500), 'walking', cfg) // useless accuracy
    expect(b.points).toHaveLength(3)
    expect(b.points[0]).toMatchObject({ accuracy_m: 8, speed_mps: null, recorded_at: new Date(T0).toISOString() })
    const { batch, rest } = takeBatch(b, 2)
    expect(batch).toHaveLength(2)
    expect(rest.points).toHaveLength(1)
  })
})

describe('timers and stages', () => {
  it('halfway comes at the midpoint of the scheduled duration', () => {
    const start = new Date(T0)
    const due = halfwayDueAt(start, 30)
    expect(due.getTime() - T0).toBe(15 * 60_000)
    expect(halfwayStatus(new Date(T0), null, null)).toEqual({ status: 'not_started', secondsLeft: 0 })
    expect(halfwayStatus(new Date(T0 + 60_000), due, null)).toEqual({ status: 'waiting', secondsLeft: 14 * 60 })
    expect(halfwayStatus(due, due, null).status).toBe('due')
    expect(halfwayStatus(due, due, due).status).toBe('done')
  })

  it('the shift timer counts elapsed and remaining, and keeps counting past the end', () => {
    expect(shiftTimer(new Date(T0), null, 30)).toEqual({ elapsedS: 0, remainingS: 1800, overS: 0 })
    expect(shiftTimer(new Date(T0 + 1122_000), new Date(T0), 30)).toEqual({ elapsedS: 1122, remainingS: 678, overS: 0 })
    expect(shiftTimer(new Date(T0 + 1900_000), new Date(T0), 30)).toMatchObject({ remainingS: 0, overS: 100 })
    expect(formatTimer(1122)).toBe('00:18:42')
    expect(formatTimer(-5)).toBe('00:00:00')
    expect(formatTimer(3725)).toBe('01:02:05')
  })

  it('the owner no-show wait is 15 minutes from arrival', () => {
    const arrived = new Date(T0)
    expect(ownerWait(arrived, new Date(T0 + 60_000))).toEqual({ secondsLeft: 840, canConfirm: false })
    expect(ownerWait(arrived, new Date(T0 + 15 * 60_000))).toEqual({ secondsLeft: 0, canConfirm: true })
  })

  it('shows one stage at a time with one button', () => {
    const waiting = { status: 'waiting' as const, secondsLeft: 300 }
    const due = { status: 'due' as const, secondsLeft: 0 }
    const st = (state: Parameters<typeof walkStage>[0]['state'], extra: Partial<Parameters<typeof walkStage>[0]> = {}) =>
      walkStage({ state, halfwayDone: false, halfway: waiting, routeChosen: true, ...extra })
    expect(st('claimed')).toMatchObject({ key: 'arrive', index: 1, button: 'Arrived', enabled: true })
    expect(st('claimed', { geo: 'arrived' }).hint).toMatch(/at the house/)
    expect(st('arrived')).toMatchObject({ key: 'start', index: 2, button: 'Start walk', enabled: true })
    expect(st('arrived', { routeChosen: false })).toMatchObject({ enabled: false })
    expect(st('walking')).toMatchObject({ key: 'halfway', index: 3, button: 'Halfway update', enabled: false, hint: 'Halfway update in 5 min.' })
    expect(st('walking', { halfway: due })).toMatchObject({ enabled: true })
    expect(st('walking', { halfwayDone: true })).toMatchObject({ key: 'return', index: 4, button: 'Heading home' })
    expect(st('dropping_off')).toMatchObject({ key: 'dropoff', index: 5, button: 'Drop-off' })
    expect(st('complete')).toMatchObject({ key: 'done', button: null })
  })
})
