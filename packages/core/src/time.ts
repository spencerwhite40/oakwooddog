/**
 * Time helpers. Everything is stored in UTC and shown in America/New_York.
 * Implemented with Intl only, so it is DST safe without a date library.
 */

export const TZ = 'America/New_York'
export const HOUR_MS = 3_600_000
export const MINUTE_MS = 60_000
export const DAY_MS = 86_400_000

export function hoursUntil(start: Date, now: Date): number {
  return (start.getTime() - now.getTime()) / HOUR_MS
}

export function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * MINUTE_MS)
}

export function addHours(d: Date, hours: number): Date {
  return new Date(d.getTime() + hours * HOUR_MS)
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS)
}

export type LocalParts = {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
  second: number
  weekday: number // 0 Sunday .. 6 Saturday
}

const partsFormatter = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string): Intl.DateTimeFormat {
  let f = partsFormatter.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    })
    partsFormatter.set(tz, f)
  }
  return f
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function localParts(d: Date, tz: string = TZ): LocalParts {
  const parts = fmt(tz).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
  }
}

/** YYYY-MM-DD of the local calendar date. */
export function localDate(d: Date, tz: string = TZ): string {
  const p = localParts(d, tz)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

export function localTime(d: Date, tz: string = TZ): string {
  const p = localParts(d, tz)
  return `${pad(p.hour)}:${pad(p.minute)}`
}

export function localWeekday(d: Date, tz: string = TZ): number {
  return localParts(d, tz).weekday
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Offset of tz from UTC at instant d, in minutes (New York is -300 or -240). */
export function tzOffsetMinutes(d: Date, tz: string = TZ): number {
  const p = localParts(d, tz)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / MINUTE_MS)
}

/**
 * The UTC instant for a local wall-clock date and time. During the spring-forward gap the time
 * is moved forward an hour; during the fall-back overlap the first (daylight) instant is used.
 */
export function zonedToUtc(date: string, time: string, tz: string = TZ): Date {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number]
  const [h, mi] = time.split(':').map(Number) as [number, number]
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const before = wall - tzOffsetMinutes(new Date(wall - DAY_MS), tz) * MINUTE_MS
  const after = wall - tzOffsetMinutes(new Date(wall + DAY_MS), tz) * MINUTE_MS
  const matches = (t: number) => {
    const p = localParts(new Date(t), tz)
    return p.year === y && p.month === mo && p.day === d && p.hour === h && p.minute === mi
  }
  const valid = [before, after].filter(matches)
  // Overlap (fall back): both are valid, take the earlier. Gap (spring forward): neither is, so use the
  // pre-transition offset, which lands the same distance past the gap.
  return new Date(valid.length ? Math.min(...valid) : before)
}

/** Add whole local days to a YYYY-MM-DD date string. */
export function addLocalDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** Weekday (0 Sunday) of a YYYY-MM-DD date string. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** The Monday (local) that starts the week containing `date`. Weeks run Monday to Sunday. */
export function weekStartMonday(date: string): string {
  const wd = weekdayOf(date)
  return addLocalDays(date, wd === 0 ? -6 : 1 - wd)
}

// ---------- Holidays (section B) ----------

function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7
  return `${year}-${pad(month)}-${pad(day)}`
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastWd = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay()
  const day = lastDay - ((lastWd - weekday + 7) % 7)
  return `${year}-${pad(month)}-${pad(day)}`
}

/** The default holiday list: New Year's Day, Memorial Day, Independence Day, Labor Day, Thanksgiving, Christmas Day. */
export function defaultHolidays(year: number): { date: string; name: string }[] {
  return [
    { date: `${year}-01-01`, name: "New Year's Day" },
    { date: lastWeekday(year, 5, 1), name: 'Memorial Day' },
    { date: `${year}-07-04`, name: 'Independence Day' },
    { date: nthWeekday(year, 9, 1, 1), name: 'Labor Day' },
    { date: nthWeekday(year, 11, 4, 4), name: 'Thanksgiving' },
    { date: `${year}-12-25`, name: 'Christmas Day' },
  ]
}

export function isHoliday(start: Date, holidays: ReadonlySet<string> | readonly string[], tz: string = TZ): boolean {
  const set = holidays instanceof Set ? holidays : new Set(holidays as readonly string[])
  return set.has(localDate(start, tz))
}

/** Human formats used in copy: "Tuesday at 4:30", "Tue, Dec 2". */
export function formatDayTime(d: Date, tz: string = TZ): string {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(d)
  return `${day} at ${formatClock(d, tz)}`
}

export function formatClock(d: Date, tz: string = TZ): string {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d)
  return s.replace(':00', '').replace(/\s?(AM|PM)$/, (m) => m.trim().toLowerCase().replace('am', ' a.m.').replace('pm', ' p.m.'))
}

export function formatShortDate(d: Date, tz: string = TZ): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d)
}
