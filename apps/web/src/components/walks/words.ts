import { formatClock } from '@opc/core'
import type { WalkStatus } from '@opc/ui'

/** Owner-facing walk words and times, always in Oakwood's time zone. */
const TZ = 'America/New_York'

/** "10 a.m.", "2:30 p.m.": one clock style across the app. */
export const clock = (iso: string) => formatClock(new Date(iso), TZ)

export const dayAndTime = (iso: string) =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso))}, ${clock(iso)}`

export const longDay = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(iso))

/** "Week of Mon, Dec 7" from a yyyy-mm-dd Monday. */
export const weekLabel = (monday: string) =>
  `Week of ${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${monday}T12:00:00Z`))}`

export const monthLabel = (ym: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${ym}-15T12:00:00Z`))

/** Shift state to the G-08 badge. */
export function badgeFor(state: string, onHold = false): { status: WalkStatus; label: string } {
  if (onHold) return { status: 'hold', label: 'Weather hold' }
  switch (state) {
    case 'open':
      return { status: 'booked', label: 'Finding your walker' }
    case 'claimed':
      return { status: 'assigned', label: 'Walker confirmed' }
    case 'arrived':
      return { status: 'on-the-way', label: 'Walker arrived' }
    case 'walking':
      return { status: 'walking', label: 'On the walk' }
    case 'dropping_off':
      return { status: 'walking', label: 'Heading home' }
    case 'complete':
      return { status: 'done', label: 'Done' }
    case 'no_show':
      return { status: 'problem', label: 'Missed' }
    default:
      return { status: 'canceled', label: 'Cancelled' }
  }
}

export const distanceWords = (m: number) => (m >= 160 ? `${(m / 1609.344).toFixed(1)} miles` : `${Math.round(m * 3.281)} feet`)
export const durationWords = (s: number) => {
  const min = Math.round(s / 60)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} hr ${min % 60} min`
}
export const ageWords = (s: number) => (s < 60 ? 'Updated just now' : s < 3600 ? `Updated ${Math.round(s / 60)} min ago` : 'Updated over an hour ago')
