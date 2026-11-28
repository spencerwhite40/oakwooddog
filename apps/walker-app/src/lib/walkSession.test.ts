import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import { destination, type Reading } from '@opc/core'
import { flushPoints, halfwaySent, newSession, onButton, onReading, routeChosen, type Outgoing, type WalkSession } from './walkSession'

// W-06 on the phone: what the active-shift screen and the background task queue for the server.

const HOME = { lat: 39.7181, lng: -84.1766 }
const t0 = Date.parse('2026-11-28T15:00:00Z')
const at = (s: number) => new Date(t0 + s * 1000)
const near = (s: number, m = 10, acc = 8): Reading => ({ ...destination(HOME, 90, m), accuracyM: acc, at: at(s) })

function run(s: WalkSession, rs: Reading[]) {
  const out: Outgoing[] = []
  const prompts: string[] = []
  for (const r of rs) {
    const x = onReading(s, r, cfg)
    s = x.session
    out.push(...x.out)
    prompts.push(...x.prompts)
  }
  return { s, out, prompts }
}

const fresh = (routeChosen = true) =>
  newSession({ shiftId: 'shift-1', home: HOME, state: 'claimed', durationMin: 30, walkStartedAt: null, halfwayDoneAt: null, routeChosen })

describe('the walk session', () => {
  it('uploads no location at all before arrival', () => {
    const approach = Array.from({ length: 30 }, (_, i) => ({ ...destination(HOME, 90, 2000 - i * 50), accuracyM: 8, at: at(i * 10) }))
    const r = run(fresh(), approach.slice(0, 25))
    expect(r.out).toEqual([])
    expect(r.s.buffer.points).toEqual([])
  })

  it('queues arrival on two good readings at the door, then records from there', () => {
    const r = run(fresh(), [near(0), near(10)])
    expect(r.out[0]).toEqual({ kind: 'arrive', payload: { manual: false, lat: expect.any(Number), lng: expect.any(Number) } })
    expect(r.out.filter((o) => o.kind === 'points')).toHaveLength(1)
    // Arrival goes in the queue ahead of the first points.
    expect(r.out.map((o) => o.kind)).toEqual(['arrive', 'points'])
  })

  it('asks for a route instead of starting the walk when none is chosen', () => {
    const a = run(fresh(false), [near(0), near(10)])
    const leave = run(a.s, [near(20, 150)])
    expect(leave.prompts).toEqual(['pick_route'])
    expect(leave.out.some((o) => o.kind === 'start')).toBe(false)
    expect(leave.s.machine.phase).toBe('arrived')
    const b = run(routeChosen(leave.s), [near(30, 150)])
    expect(b.out.some((o) => o.kind === 'start')).toBe(true)
    expect(onButton(fresh(false), 'start', at(0), null).prompts).toEqual(['pick_route'])
  })

  it('prompts for the halfway update when back home early, and returns once it is sent', () => {
    let s = run(fresh(), [near(0), near(10), near(20, 200)]).s
    const back = run(s, [near(1000), near(1010)])
    expect(back.prompts).toEqual(['halfway_needed'])
    expect(back.out.some((o) => o.kind === 'return')).toBe(false)
    s = halfwaySent(back.s)
    const out = run(s, [near(1100, 300), near(1200), near(1210)])
    expect(out.out.some((o) => o.kind === 'return')).toBe(true)
  })

  it('batches points every minute and flushes on demand', () => {
    let s = run(fresh(), [near(0), near(10)]).s
    const r = run(s, [near(20, 40), near(30, 60)])
    expect(r.out).toEqual([])
    s = r.s
    const f = flushPoints(s, at(40))
    expect(f.out[0]!.kind).toBe('points')
    expect(f.session.buffer.points).toEqual([])
    expect(flushPoints(f.session, at(41)).out).toEqual([])
  })

  it('takes the manual buttons and marks them manual', () => {
    const a = onButton(fresh(), 'arrive', at(0), HOME)
    expect(a.out).toEqual([{ kind: 'arrive', payload: { manual: true, lat: HOME.lat, lng: HOME.lng } }])
    const s = onButton(a.session, 'start', at(5), null)
    expect(s.out).toEqual([{ kind: 'start', payload: { manual: true } }])
    expect(onButton(s.session, 'return', at(6), null).out).toEqual([])
  })
})
