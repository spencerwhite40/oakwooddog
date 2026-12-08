import { useEffect, useState } from 'react'
import { defaults as cfg } from '@opc/config'
import type { MyShiftDetailView, ShiftState } from '@opc/core'
import type { QueueRunner } from '@/lib/queue'
import { flushPoints, halfwaySent, newSession, onButton, onReading, routeChosen, type Outgoing, type Prompt, type WalkSession } from '@/lib/walkSession'
import { onLocation, startTracking, stopTracking, takeStashedReadings, watchForeground, currentPosition } from '@/native/location'
import { setSetting } from '@/native/storage'

/**
 * The one active walk, shared by the active-shift screen and the background location task. Location
 * readings feed the walk session; what it emits goes into the offline queue. Background tracking starts
 * at arrival and stops at drop-off. On the way to the house the app only watches in the foreground to
 * notice arrival, and records nothing.
 */

let session: WalkSession | null = null
let runner: QueueRunner | null = null
let prompts: Prompt[] = []
let stopWatch: (() => void) | null = null
/**
 * Whether the phone is recording the route: 'off' before arrival or in demo mode, 'on' once tracking
 * runs, 'failed' when the phone refused (location off or denied), so the walk screen can say so.
 */
export type Tracking = 'off' | 'on' | 'failed'
let tracking: Tracking = 'off'
/** Demo mode drives the walk with buttons and Simulate arrival only: no GPS. */
let nativeOn = true
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

async function send(out: Outgoing[]) {
  if (!runner || !session) return
  for (const o of out) await runner.add(o.kind, session.shiftId, o.payload)
}

async function phaseChanged() {
  if (!session || !nativeOn) return
  if (session.machine.phase === 'arrived' || session.machine.phase === 'walking' || session.machine.phase === 'returned') {
    stopWatch?.()
    stopWatch = null
    const ok = await startTracking().catch(() => false)
    if (tracking !== (ok ? 'on' : 'failed')) {
      tracking = ok ? 'on' : 'failed'
      emit()
    }
  }
}

/** Try the recording again, after the walker fixed their location settings. */
export async function retryTracking() {
  tracking = 'off'
  await phaseChanged()
  emit()
}

function take(r: Parameters<typeof onReading>[1]) {
  if (!session) return
  const x = onReading(session, r, cfg)
  session = x.session
  if (x.prompts.length) prompts = [...new Set([...prompts, ...x.prompts])]
  void send(x.out)
}

onLocation((r) => {
  // No walk loaded yet (the phone relaunched the app in the background): the reading is kept for later.
  if (!session) return false
  const x = onReading(session, r, cfg)
  const before = session.machine.phase
  session = x.session
  if (x.prompts.length) prompts = [...new Set([...prompts, ...x.prompts])]
  void send(x.out)
  if (session.machine.phase !== before) void phaseChanged()
  emit()
  return true
})

export async function beginWalk(d: MyShiftDetailView, q: QueueRunner, opts: { native: boolean; rebuild?: boolean } = { native: true }) {
  runner = q
  nativeOn = opts.native
  if (session?.shiftId !== d.id || opts.rebuild) {
    if (d.address.lat == null || d.address.lng == null) return
    session = newSession({
      shiftId: d.id,
      home: { lat: d.address.lat, lng: d.address.lng },
      state: d.state as ShiftState,
      durationMin: d.durationMin,
      walkStartedAt: d.walk.walkStartedAt ? new Date(d.walk.walkStartedAt) : null,
      halfwayDoneAt: d.walk.halfwayDoneAt ? new Date(d.walk.halfwayDoneAt) : null,
      routeChosen: Boolean(d.walk.routeOptionId || d.walk.ownRoute),
    })
    prompts = []
    tracking = 'off'
    await setSetting('activeShift', d.id).catch(() => {})
  }
  // Readings the phone took before the walk was loaded go in first, oldest first.
  if (opts.native) for (const r of await takeStashedReadings()) take(r)
  if (!nativeOn) {
    emit()
    return
  }
  if (session.machine.phase === 'approaching' && !stopWatch) {
    stopWatch = await watchForeground((r) => {
      if (!session) return false
      take(r)
      if (session.machine.phase !== 'approaching') void phaseChanged()
      emit()
      return true
    }).catch(() => null)
  } else await phaseChanged()
  emit()
}

export async function press(step: 'arrive' | 'start' | 'return') {
  if (!session) return
  const here = step === 'arrive' && nativeOn ? await currentPosition() : null
  const x = onButton(session, step, new Date(), here)
  session = x.session
  if (x.prompts.length) prompts = [...new Set([...prompts, ...x.prompts])]
  await send(x.out)
  await phaseChanged()
  emit()
}

export async function pickedRoute() {
  if (!session) return
  session = routeChosen(session)
  prompts = prompts.filter((p) => p !== 'pick_route')
  emit()
}

export function halfwayQueued() {
  if (!session) return
  session = halfwaySent(session)
  prompts = prompts.filter((p) => p !== 'halfway_needed')
  emit()
}

/** Drop-off, owner no-show or sign out: last points go up, tracking stops. */
export async function endWalk() {
  if (session) await setSetting(`walk:${session.shiftId}`, null).catch(() => {})
  if (session) {
    const f = flushPoints(session, new Date())
    session = f.session
    await send(f.out)
  }
  stopWatch?.()
  stopWatch = null
  await stopTracking().catch(() => {})
  await takeStashedReadings().catch(() => [])
  session = null
  prompts = []
  tracking = 'off'
  await setSetting('activeShift', null).catch(() => {})
  emit()
}

export function useWalkSession() {
  const [, set] = useState(0)
  useEffect(() => {
    const f = () => set((n) => n + 1)
    subs.add(f)
    return () => void subs.delete(f)
  }, [])
  return { session, prompts, tracking }
}
