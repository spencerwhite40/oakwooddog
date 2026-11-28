import type { Config } from '@opc/config'
import {
  bufferReading,
  emptyBuffer,
  manualStep,
  markHalfwayDone,
  recordsLocation,
  stepWalk,
  takeBatch,
  walkFromShift,
  type LatLng,
  type LocationBuffer,
  type PointOut,
  type Reading,
  type WalkEvent,
  type WalkMachine,
} from '@opc/core'
import type { ShiftState } from '@opc/core'

/**
 * The active walk on the phone (W-06), as a pure reducer: a location reading or a button press goes in,
 * and out come the steps to queue for the server and the prompts to show. The background location task
 * and the screen both drive it; nothing here touches the phone.
 *
 * - Nothing is recorded or queued before arrival: the buffer only takes readings once the machine says
 *   the walk records location (WP-4.5, privacy).
 * - Walk start is automatic only when a route was chosen; otherwise the walker is asked to pick one.
 * - Points go up in batches of up to 500, every minute or every 30 points, whichever comes first.
 */

export const BATCH_EVERY_MS = 60_000
export const BATCH_EVERY_POINTS = 30

export type WalkSession = {
  shiftId: string
  home: LatLng
  machine: WalkMachine
  buffer: LocationBuffer
  routeChosen: boolean
  lastBatchAt: number | null
}

export type Outgoing =
  | { kind: 'arrive'; payload: { manual: boolean; lat: number | null; lng: number | null } }
  | { kind: 'start'; payload: { manual: boolean } }
  | { kind: 'return'; payload: Record<string, never> }
  | { kind: 'points'; payload: { points: PointOut[] } }

export type Prompt = 'pick_route' | 'halfway_needed'

export type StepResult = { session: WalkSession; out: Outgoing[]; prompts: Prompt[]; event: WalkEvent | null }

export function newSession(input: {
  shiftId: string
  home: LatLng
  state: ShiftState
  durationMin: number
  walkStartedAt: Date | null
  halfwayDoneAt: Date | null
  routeChosen: boolean
}): WalkSession {
  return {
    shiftId: input.shiftId,
    home: input.home,
    machine: walkFromShift(input),
    buffer: emptyBuffer,
    routeChosen: input.routeChosen,
    lastBatchAt: null,
  }
}

function forEvent(e: WalkEvent, at: LatLng | null): Outgoing | null {
  if (e.type === 'arrived') return { kind: 'arrive', payload: { manual: e.manual, lat: at?.lat ?? null, lng: at?.lng ?? null } }
  if (e.type === 'walk_started') return { kind: 'start', payload: { manual: e.manual } }
  if (e.type === 'returned') return { kind: 'return', payload: {} }
  return null
}

function maybeBatch(s: WalkSession, now: number, force: boolean): { session: WalkSession; out: Outgoing[] } {
  const n = s.buffer.points.length
  if (!n) return { session: s, out: [] }
  const due = force || n >= BATCH_EVERY_POINTS || s.lastBatchAt == null || now - s.lastBatchAt >= BATCH_EVERY_MS
  if (!due) return { session: s, out: [] }
  const { batch, rest } = takeBatch(s.buffer, 500)
  return { session: { ...s, buffer: rest, lastBatchAt: now }, out: [{ kind: 'points', payload: { points: batch } }] }
}

/** A reading from the GPS. */
export function onReading(s: WalkSession, r: Reading & { speedMps?: number | null }, cfg: Config): StepResult {
  const before = s.machine
  const stepped = stepWalk(before, s.home, r, cfg)
  let event = stepped.event
  let machine = stepped.machine
  const prompts: Prompt[] = []
  const out: Outgoing[] = []

  if (event?.type === 'walk_started' && !s.routeChosen) {
    // Leaving with no route picked: hold the start and ask.
    machine = before
    event = null
    prompts.push('pick_route')
  }
  if (event?.type === 'halfway_needed') prompts.push('halfway_needed')
  if (event) {
    const o = forEvent(event, r)
    if (o) out.push(o)
  }
  // The reading that triggered arrival is the first one recorded.
  const buffer = bufferReading(s.buffer, r, machine.phase, cfg)
  const next = { ...s, machine, buffer }
  // Location reaches the server only after the arrival step is queued ahead of it.
  const b = recordsLocation(machine.phase) ? maybeBatch(next, r.at.getTime(), event?.type === 'returned') : { session: next, out: [] }
  return { session: b.session, out: [...out, ...b.out], prompts, event }
}

/** The Arrived, Start walk and Heading home buttons. */
export function onButton(s: WalkSession, step: 'arrive' | 'start' | 'return', at: Date, here: LatLng | null): StepResult {
  if (step === 'start' && !s.routeChosen) return { session: s, out: [], prompts: ['pick_route'], event: null }
  const m = manualStep(s.machine, step, at)
  if (!m) return { session: s, out: [], prompts: [], event: null }
  const o = forEvent(m.event, here)
  const session = { ...s, machine: m.machine }
  const flush = step === 'return' ? maybeBatch(session, at.getTime(), true) : { session, out: [] }
  return { session: flush.session, out: [...(o ? [o] : []), ...flush.out], prompts: [], event: m.event }
}

export const routeChosen = (s: WalkSession): WalkSession => ({ ...s, routeChosen: true })
export const halfwaySent = (s: WalkSession): WalkSession => ({ ...s, machine: markHalfwayDone(s.machine) })

/** Send whatever is buffered now (app going to the background, or the drop-off screen opening). */
export function flushPoints(s: WalkSession, now: Date): { session: WalkSession; out: Outgoing[] } {
  return maybeBatch(s, now.getTime(), true)
}
