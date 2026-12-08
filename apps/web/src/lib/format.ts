import { formatClock } from '@opc/core'

/** Owner-facing date and time words, always in Oakwood's time zone. */
const TZ = 'America/New_York'

export function walkWhen(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const key = (x: Date) => day.format(x)
  // "10 a.m.", "2:30 p.m.": the same clock style as the booking screens.
  const time = formatClock(d, TZ)
  const tomorrow = new Date(now.getTime() + 86_400_000)
  if (key(d) === key(now)) return `Today at ${time}`
  if (key(d) === key(tomorrow)) return `Tomorrow at ${time}`
  return `${new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'short', day: 'numeric' }).format(d)} at ${time}`
}

export function shortDate(isoOrDate: string): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)
    ? new Date(`${isoOrDate}T12:00:00Z`)
    : new Date(isoOrDate)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(d)
}

/** Shift states in owner words (G-08 status). */
export const WALK_STATE_WORDS: Record<string, string> = {
  open: 'Finding your walker',
  claimed: 'Walker confirmed',
  arrived: 'Walker arrived',
  walking: 'On the walk',
  dropping_off: 'Heading home',
  complete: 'Complete',
  cancelled: 'Cancelled',
  no_show: 'Missed',
}

export const dogList = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? 'Your dog')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** US numbers as (937) 555-0142; anything else (extensions, international) is shown as typed. */
export function formatPhone(raw: string): string {
  const d = raw.replace(/\D/g, '')
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`
  if (ten.length === 7) return `${ten.slice(0, 3)}-${ten.slice(3)}`
  return raw
}
