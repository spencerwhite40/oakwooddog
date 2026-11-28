/**
 * The walk on the phone (WP-4.5 to WP-4.8, W-06). Pure and tested without a phone: the geofence state
 * machine for arrival, walk start, halfway and return, the halfway timer, the shift timer (G-22), the
 * stage the active-shift screen shows, the owner-not-at-the-door wait (P-15) and the location buffer.
 *
 * Rules (Geofence and tracking specification, WP-4.6):
 * - Arrival: two consecutive good readings (accuracy goodAccuracyM or better) within arrivalRadiusM.
 * - Walk start: after arrival, one good reading more than walkStartDistanceM from the house.
 * - Return: two consecutive good readings back within arrivalRadiusM after the walk started, once the
 *   halfway update is done. Back in the zone with the halfway update due and not sent prompts it first.
 *   Back in the zone before the halfway point is circling back: the same walk carries on.
 * - Poor readings never trigger anything and break a streak. So does a gap in the signal: two readings
 *   more than MAX_STREAK_GAP_S apart are not consecutive.
 * - After the return nothing more is detected; leaving again before drop-off is still the same walk.
 * - Nothing is recorded or uploaded before arrival.
 */
import type { Config } from '@opc/config'
import { haversineMeters, shouldSample, type LatLng, type Reading } from './geo'
import type { ShiftState } from './shiftMachine'

export type WalkPhase = 'approaching' | 'arrived' | 'walking' | 'returned' | 'done'

export type WalkEvent =
  | { type: 'arrived'; at: Date; manual: boolean }
  | { type: 'walk_started'; at: Date; manual: boolean }
  | { type: 'halfway_needed'; at: Date }
  | { type: 'returned'; at: Date; manual: boolean }

export type WalkMachine = {
  phase: WalkPhase
  /** Consecutive good readings meeting the pending condition. */
  streak: number
  /** Time of the last reading counted in the streak, ms since epoch. */
  lastStreakAt: number | null
  durationMin: number
  walkStartedAt: number | null
  halfwayDone: boolean
  /** The halfway prompt was raised for the current visit to the zone. */
  halfwayPrompted: boolean
}

/** Readings further apart than this do not count as consecutive (a dropped signal). */
export const MAX_STREAK_GAP_S = 30
/** P-15: how long the walker waits at the door before an owner no-show can be recorded. */
export const OWNER_WAIT_MINUTES = 15

export function newWalk(durationMin: number): WalkMachine {
  return { phase: 'approaching', streak: 0, lastStreakAt: null, durationMin, walkStartedAt: null, halfwayDone: false, halfwayPrompted: false }
}

/** Rebuild the machine from the server's shift after the app restarts. */
export function walkFromShift(s: {
  state: ShiftState
  durationMin: number
  walkStartedAt: Date | null
  halfwayDoneAt: Date | null
}): WalkMachine {
  const m = newWalk(s.durationMin)
  const phase: WalkPhase =
    s.state === 'arrived' ? 'arrived' : s.state === 'walking' ? 'walking' : s.state === 'dropping_off' ? 'returned' : s.state === 'claimed' || s.state === 'open' ? 'approaching' : 'done'
  return { ...m, phase, walkStartedAt: s.walkStartedAt ? s.walkStartedAt.getTime() : null, halfwayDone: s.halfwayDoneAt != null }
}

/** The midpoint of the scheduled duration, counted from walk start (the SQL uses the same rule). */
export function halfwayDueAt(walkStartedAt: Date, durationMin: number): Date {
  return new Date(walkStartedAt.getTime() + durationMin * 30_000)
}

function dueAt(m: WalkMachine): number | null {
  return m.walkStartedAt == null ? null : m.walkStartedAt + m.durationMin * 30_000
}

const reset = (m: WalkMachine): WalkMachine => ({ ...m, streak: 0, lastStreakAt: null })

/** Feed one reading. Returns the new machine and the event it caused, if any. */
export function stepWalk(m: WalkMachine, home: LatLng, r: Reading, cfg: Config): { machine: WalkMachine; event: WalkEvent | null } {
  const g = cfg.geo
  if (m.phase === 'returned' || m.phase === 'done') return { machine: m, event: null }
  const t = r.at.getTime()
  if (r.accuracyM > g.goodAccuracyM) return { machine: reset(m), event: null }
  // A reading after a long silence starts a new streak.
  const base = m.lastStreakAt != null && t - m.lastStreakAt > MAX_STREAK_GAP_S * 1000 ? reset(m) : m
  const dist = haversineMeters(home, r)

  if (base.phase === 'arrived') {
    if (dist > g.walkStartDistanceM) {
      return { machine: { ...reset(base), phase: 'walking', walkStartedAt: t, halfwayPrompted: false }, event: { type: 'walk_started', at: r.at, manual: false } }
    }
    return { machine: base, event: null }
  }

  const inZone = dist <= g.arrivalRadiusM
  if (!inZone) {
    // Leaving the zone ends a visit to it, so a later return can prompt the halfway update again.
    return { machine: { ...reset(base), halfwayPrompted: base.phase === 'walking' ? false : base.halfwayPrompted }, event: null }
  }
  const streak = base.streak + 1
  const counted = { ...base, streak, lastStreakAt: t }
  if (streak < g.consecutiveGoodReadings) return { machine: counted, event: null }

  if (base.phase === 'approaching') return { machine: { ...reset(counted), phase: 'arrived' }, event: { type: 'arrived', at: r.at, manual: false } }

  // walking, back at the house
  if (base.halfwayDone) return { machine: { ...reset(counted), phase: 'returned' }, event: { type: 'returned', at: r.at, manual: false } }
  const due = dueAt(base)
  if (due != null && t >= due && !base.halfwayPrompted) {
    return { machine: { ...reset(counted), halfwayPrompted: true }, event: { type: 'halfway_needed', at: r.at } }
  }
  // Circling back before the halfway point, or already prompted: the walk carries on.
  return { machine: reset(counted), event: null }
}

/** Run a path through the machine. Used by tests and the demo simulator. */
export function runWalk(
  m: WalkMachine,
  home: LatLng,
  readings: readonly Reading[],
  cfg: Config,
  opts: { halfwayDoneAt?: Date } = {},
): { machine: WalkMachine; events: WalkEvent[] } {
  let cur = m
  const events: WalkEvent[] = []
  for (const r of readings) {
    if (opts.halfwayDoneAt && !cur.halfwayDone && r.at.getTime() >= opts.halfwayDoneAt.getTime() && cur.phase === 'walking') cur = markHalfwayDone(cur)
    const out = stepWalk(cur, home, r, cfg)
    cur = out.machine
    if (out.event) events.push(out.event)
  }
  return { machine: cur, events }
}

export function markHalfwayDone(m: WalkMachine): WalkMachine {
  return { ...m, halfwayDone: true }
}

/**
 * The manual "I've arrived", "Start walk" and "Heading home" buttons. They move the machine the same way a
 * reading would and carry manual = true, which the server flags for review. Null when the step does not apply.
 */
export function manualStep(m: WalkMachine, step: 'arrive' | 'start' | 'return', at: Date): { machine: WalkMachine; event: WalkEvent } | null {
  if (step === 'arrive' && m.phase === 'approaching') return { machine: { ...reset(m), phase: 'arrived' }, event: { type: 'arrived', at, manual: true } }
  if (step === 'start' && m.phase === 'arrived') {
    return { machine: { ...reset(m), phase: 'walking', walkStartedAt: at.getTime() }, event: { type: 'walk_started', at, manual: true } }
  }
  if (step === 'return' && m.phase === 'walking' && m.halfwayDone) return { machine: { ...reset(m), phase: 'returned' }, event: { type: 'returned', at, manual: true } }
  return null
}

export function finishWalk(m: WalkMachine): WalkMachine {
  return { ...reset(m), phase: 'done' }
}

/** Location is recorded only from arrival until the walk is done. */
export function recordsLocation(phase: WalkPhase): boolean {
  return phase === 'arrived' || phase === 'walking' || phase === 'returned'
}

// ---------- timers ----------

export type HalfwayStatus = { status: 'not_started' | 'waiting' | 'due' | 'done'; secondsLeft: number }

export function halfwayStatus(now: Date, due: Date | null, doneAt: Date | null): HalfwayStatus {
  if (doneAt) return { status: 'done', secondsLeft: 0 }
  if (!due) return { status: 'not_started', secondsLeft: 0 }
  const left = Math.ceil((due.getTime() - now.getTime()) / 1000)
  return left > 0 ? { status: 'waiting', secondsLeft: left } : { status: 'due', secondsLeft: 0 }
}

/** G-22: elapsed and remaining time. Counts from walk start, or arrival before the walk starts. */
export function shiftTimer(now: Date, startedAt: Date | null, durationMin: number): { elapsedS: number; remainingS: number; overS: number } {
  if (!startedAt) return { elapsedS: 0, remainingS: durationMin * 60, overS: 0 }
  const elapsedS = Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 1000))
  const total = durationMin * 60
  return { elapsedS, remainingS: Math.max(0, total - elapsedS), overS: Math.max(0, elapsedS - total) }
}

/** 00:18:42 */
export function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`
}

/** P-15: the owner is not at the door. The wait counts from arrival. */
export function ownerWait(arrivedAt: Date, now: Date, minutes = OWNER_WAIT_MINUTES): { secondsLeft: number; canConfirm: boolean } {
  const left = Math.ceil((arrivedAt.getTime() + minutes * 60_000 - now.getTime()) / 1000)
  return { secondsLeft: Math.max(0, left), canConfirm: left <= 0 }
}

// ---------- the stage on W-06 ----------

export type StageKey = 'arrive' | 'start' | 'halfway' | 'return' | 'dropoff' | 'done'
export type Stage = { key: StageKey; index: number; total: 5; label: string; button: string | null; enabled: boolean; hint: string }

/** One stage at a time with one big button: Arrived, Start walk, Halfway update, Heading home, Drop-off. */
export function walkStage(input: {
  state: ShiftState
  halfwayDone: boolean
  halfway: HalfwayStatus
  routeChosen: boolean
  geo?: WalkPhase
}): Stage {
  const { state } = input
  if (state === 'claimed') {
    const near = input.geo === 'arrived'
    return {
      key: 'arrive',
      index: 1,
      total: 5,
      label: 'On the way',
      button: 'Arrived',
      enabled: true,
      hint: near ? 'You are at the house. Tap Arrived.' : 'We mark you arrived when you reach the house. Tap Arrived if it does not happen.',
    }
  }
  if (state === 'arrived') {
    return {
      key: 'start',
      index: 2,
      total: 5,
      label: 'At the house',
      button: 'Start walk',
      enabled: input.routeChosen,
      hint: input.routeChosen ? 'The walk starts on its own once you are 100 m from the house.' : 'Pick a route or choose your own route before you start.',
    }
  }
  if (state === 'walking' && !input.halfwayDone) {
    const due = input.halfway.status === 'due'
    return {
      key: 'halfway',
      index: 3,
      total: 5,
      label: 'Walking',
      button: 'Halfway update',
      enabled: due,
      hint: due ? 'Time for the halfway photo and note.' : `Halfway update in ${Math.ceil(input.halfway.secondsLeft / 60)} min.`,
    }
  }
  if (state === 'walking') {
    return { key: 'return', index: 4, total: 5, label: 'Walking', button: 'Heading home', enabled: true, hint: 'Tap Heading home when you are back at the door.' }
  }
  if (state === 'dropping_off') {
    return { key: 'dropoff', index: 5, total: 5, label: 'Back home', button: 'Drop-off', enabled: true, hint: 'Rate the dog and send the report to the owner.' }
  }
  return { key: 'done', index: 5, total: 5, label: 'Done', button: null, enabled: false, hint: 'This walk is finished.' }
}

// ---------- the location buffer ----------

export type PointOut = { lat: number; lng: number; accuracy_m: number; speed_mps?: number | null; recorded_at: string }
export type LocationBuffer = { last: Reading | null; points: PointOut[] }

export const emptyBuffer: LocationBuffer = { last: null, points: [] }

/** Keep a reading when the walk records location and it is due (every sampleSeconds or sampleMeters moved). */
export function bufferReading(buf: LocationBuffer, r: Reading & { speedMps?: number | null }, phase: WalkPhase, cfg: Config): LocationBuffer {
  if (!recordsLocation(phase)) return buf
  if (r.accuracyM > cfg.geo.goodAccuracyM * 2) return buf
  if (!shouldSample(buf.last, r, cfg)) return buf
  return {
    last: r,
    points: [...buf.points, { lat: r.lat, lng: r.lng, accuracy_m: r.accuracyM, speed_mps: r.speedMps ?? null, recorded_at: r.at.toISOString() }],
  }
}

/** Take up to `max` points for one upload batch. */
export function takeBatch(buf: LocationBuffer, max = 500): { batch: PointOut[]; rest: LocationBuffer } {
  return { batch: buf.points.slice(0, max), rest: { ...buf, points: buf.points.slice(max) } }
}
