/** Walker-facing words for times, sizes and hours. Always in Oakwood's time zone. Safe on server and client. */
import type { SizeClass } from '@opc/config'

const TZ = 'America/New_York'

export const SIZE_WORDS: Record<SizeClass, string> = { small: 'Small', medium: 'Medium', large: 'Large', giant: 'Giant' }
export const SIZE_SHORT: Record<SizeClass, string> = { small: 'S', medium: 'M', large: 'L', giant: 'XL' }

export const SERVICE_WORDS: Record<string, string> = { walk30: '30-minute walk', walk60: '60-minute walk', checkin15: '15-minute check-in', dropin30: 'Drop-in visit', overnight: 'Overnight stay' }

const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })

/** Local YYYY-MM-DD. */
export function localDay(d: Date): string {
  return dayKey.format(d)
}

export function clock(d: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(d)
}

/** "Today", "Tomorrow" or "Tue, Dec 2". */
export function dayWords(d: Date, now = new Date()): string {
  if (localDay(d) === localDay(now)) return 'Today'
  if (localDay(d) === localDay(new Date(now.getTime() + 86_400_000))) return 'Tomorrow'
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }).format(d)
}

/** "Today at 4:30 PM". */
export function when(d: Date, now = new Date()): string {
  return `${dayWords(d, now)} at ${clock(d)}`
}

/** "in 45 minutes", "in 5 hours", "in 3 days", or "started". */
export function untilWords(start: Date, now = new Date()): string {
  const mins = Math.round((start.getTime() - now.getTime()) / 60_000)
  if (mins <= 0) return 'started'
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `in ${hours} hour${hours === 1 ? '' : 's'}`
  const days = Math.floor(hours / 24)
  return `in ${days} days`
}

/** "1 hour 35 minutes" style for walker minutes. */
export function minutesWords(m: number): string {
  const h = Math.floor(m / 60)
  const r = m % 60
  if (!h) return `${r} minutes`
  return `${h} hour${h === 1 ? '' : 's'}${r ? ` ${r} minutes` : ''}`
}

/** Local dates for the next `n` days starting today, for the board's day filter. */
export function nextDays(n: number, now = new Date()): { value: string; label: string }[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getTime() + i * 86_400_000)
    return { value: localDay(d), label: dayWords(d, now) }
  })
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
