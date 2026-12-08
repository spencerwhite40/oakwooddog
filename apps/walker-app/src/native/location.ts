import * as Location from 'expo-location'
import * as TaskManager from 'expo-task-manager'
import type { Reading } from '@opc/core'
import { getSetting, setSetting } from './storage'

/**
 * WP-4.5 background location. Tracking runs only from arrival until drop-off: startTracking is called
 * when the walk reaches the house, stopTracking at drop-off, an owner no-show or sign out. The task hands
 * each reading to the walk session, which decides what to record and queue.
 *
 * The sampling follows the spec: every 10 seconds or 10 metres, high accuracy, with the Android
 * foreground service notification the store requires for background location.
 */

export const LOCATION_TASK = 'opc-walk-location'

type Listener = (r: Reading & { speedMps: number | null }) => void
const listeners = new Set<Listener>()

export function onLocation(fn: Listener) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

function toReading(l: Location.LocationObject): Reading & { speedMps: number | null } {
  return {
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracyM: l.coords.accuracy ?? 9999,
    speedMps: l.coords.speed ?? null,
    at: new Date(l.timestamp),
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return
  // The phone may have closed the app mid-walk and woken it just for this reading: nothing is listening
  // yet, so keep the readings on the phone. The walk replays them when it is opened again.
  if (!listeners.size) {
    await stashReadings(data.locations.map(toReading)).catch(() => {})
    return
  }
  for (const l of data.locations) for (const fn of listeners) fn(toReading(l))
})

const STASH = 'stashedReadings'
/** At most a few hours of readings (one every 10 seconds), so a forgotten walk cannot fill the phone. */
const STASH_MAX = 2000

async function stashReadings(rs: (Reading & { speedMps: number | null })[]) {
  const before = JSON.parse((await getSetting(STASH)) ?? '[]') as unknown[]
  await setSetting(STASH, JSON.stringify([...before, ...rs].slice(-STASH_MAX)))
}

/** Readings taken while the app was closed, oldest first, and forgotten once read. */
export async function takeStashedReadings(): Promise<(Reading & { speedMps: number | null })[]> {
  const raw = await getSetting(STASH).catch(() => null)
  if (!raw) return []
  await setSetting(STASH, null).catch(() => {})
  try {
    return (JSON.parse(raw) as (Reading & { speedMps: number | null; at: string })[]).map((r) => ({ ...r, at: new Date(r.at) }))
  } catch {
    return []
  }
}

export type PermissionState = 'granted' | 'foreground_only' | 'denied' | 'undetermined'

export async function locationPermission(): Promise<PermissionState> {
  const fg = await Location.getForegroundPermissionsAsync()
  if (fg.status === 'undetermined') return 'undetermined'
  if (fg.status !== 'granted') return 'denied'
  const bg = await Location.getBackgroundPermissionsAsync()
  return bg.status === 'granted' ? 'granted' : 'foreground_only'
}

/** Ask after the explainer screen (P-16): first while using the app, then always. */
export async function askLocation(): Promise<PermissionState> {
  const fg = await Location.requestForegroundPermissionsAsync()
  if (fg.status !== 'granted') return 'denied'
  const bg = await Location.requestBackgroundPermissionsAsync()
  return bg.status === 'granted' ? 'granted' : 'foreground_only'
}

/** Watch while the app is open (on the way to the house: nothing is recorded, only arrival is checked). */
export async function watchForeground(fn: Listener) {
  const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 10_000, distanceInterval: 10 }, (l) => fn(toReading(l)))
  return () => sub.remove()
}

export async function startTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) return
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 10_000,
    distanceInterval: 10,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Fitness,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Walk in progress',
      notificationBody: 'Oakwood Pet Care is recording this walk for the owner.',
    },
  })
}

export async function stopTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK)
}

export async function currentPosition() {
  try {
    const l = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
    return toReading(l)
  } catch {
    return null
  }
}
