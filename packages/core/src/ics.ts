import { zonedToUtc } from './time'

/**
 * iCalendar (RFC 5545) in both directions.
 *
 * Out: subscription feeds and single-visit .ics files that Google Calendar, Apple Calendar, Outlook and
 * every other calendar app read. In: a walker's own busy calendar (a Google, Apple or Outlook iCal address),
 * turned into busy blocks for the booking guard. Only what those exports actually use is parsed: UTC,
 * TZID and all-day times, DURATION, cancelled and free events, and DAILY/WEEKLY/MONTHLY repeats with
 * INTERVAL, COUNT, UNTIL, BYDAY and EXDATE.
 */

// ---------- writing ----------

export type IcsEvent = {
  uid: string
  start: Date
  end: Date
  summary: string
  description?: string
  location?: string
  url?: string
  /** Defaults to CONFIRMED. CANCELLED removes it from subscribers' calendars. */
  status?: 'CONFIRMED' | 'TENTATIVE' | 'CANCELLED'
  /** Increase when the visit changes so calendars replace their copy. */
  sequence?: number
  updated?: Date
  /** Minutes before the start for a reminder; none when omitted. */
  alarmMin?: number
  geo?: { lat: number; lng: number }
}

export function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Lines over 75 octets continue on the next line after a space (RFC 5545 3.1). */
export function icsFold(line: string): string {
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= 75) return line
  const out: string[] = []
  let cur = ''
  let len = 0
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      len = 0
    }
    cur += ch
    len += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

export function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

export function buildIcs(opts: { name: string; events: readonly IcsEvent[]; description?: string; refreshMin?: number; now?: Date }): string {
  const stamp = icsDate(opts.now ?? new Date())
  const refresh = opts.refreshMin ?? 30
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Oakwood Pet Care//Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(opts.name)}`,
    'X-WR-TIMEZONE:America/New_York',
    ...(opts.description ? [`X-WR-CALDESC:${icsEscape(opts.description)}`] : []),
    `REFRESH-INTERVAL;VALUE=DURATION:PT${refresh}M`,
    `X-PUBLISHED-TTL:PT${refresh}M`,
  ]
  for (const e of opts.events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(e.start)}`,
      `DTEND:${icsDate(e.end)}`,
      `SUMMARY:${icsEscape(e.summary)}`,
      `STATUS:${e.status ?? 'CONFIRMED'}`,
      `SEQUENCE:${e.sequence ?? 0}`,
      'TRANSP:OPAQUE',
    )
    if (e.updated) lines.push(`LAST-MODIFIED:${icsDate(e.updated)}`)
    if (e.description) lines.push(`DESCRIPTION:${icsEscape(e.description)}`)
    if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`)
    if (e.geo) lines.push(`GEO:${e.geo.lat.toFixed(6)};${e.geo.lng.toFixed(6)}`)
    if (e.url) lines.push(`URL:${e.url}`)
    if (e.alarmMin != null && e.status !== 'CANCELLED') {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(e.summary)}`, `TRIGGER:-PT${Math.max(0, Math.round(e.alarmMin))}M`, 'END:VALARM')
    }
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(icsFold).join('\r\n') + '\r\n'
}

/** "Add to calendar" links for one visit. Apple Calendar and others use the .ics download. */
export function addToCalendarLinks(e: { start: Date; end: Date; summary: string; description?: string; location?: string }) {
  const g = new URL('https://calendar.google.com/calendar/render')
  g.searchParams.set('action', 'TEMPLATE')
  g.searchParams.set('text', e.summary)
  g.searchParams.set('dates', `${icsDate(e.start)}/${icsDate(e.end)}`)
  if (e.description) g.searchParams.set('details', e.description)
  if (e.location) g.searchParams.set('location', e.location)
  const outlook = (host: string) => {
    const o = new URL(`https://${host}/calendar/0/deeplink/compose`)
    o.searchParams.set('path', '/calendar/action/compose')
    o.searchParams.set('rru', 'addevent')
    o.searchParams.set('subject', e.summary)
    o.searchParams.set('startdt', e.start.toISOString())
    o.searchParams.set('enddt', e.end.toISOString())
    if (e.description) o.searchParams.set('body', e.description)
    if (e.location) o.searchParams.set('location', e.location)
    return o.toString()
  }
  return { google: g.toString(), outlook: outlook('outlook.live.com'), office365: outlook('outlook.office.com') }
}

// ---------- reading ----------

export type BusyBlock = { start: Date; end: Date }

type Prop = { name: string; params: Record<string, string>; value: string }

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n')
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=VALUE;PARAM="x:y":value. The first colon outside quotes ends the name and params.
  let inQuote = false
  let i = 0
  for (; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQuote = !inQuote
    else if (ch === ':' && !inQuote) break
  }
  if (i >= line.length) return null
  const [name, ...params] = line.slice(0, i).split(';')
  const p: Record<string, string> = {}
  for (const kv of params) {
    const eq = kv.indexOf('=')
    if (eq > 0) p[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: name!.toUpperCase(), params: p, value: line.slice(i + 1) }
}

/** A DATE or DATE-TIME value as a UTC instant. Floating times are read in `defaultTz`. */
export function parseIcsTime(value: string, params: Record<string, string>, defaultTz: string): { at: Date; allDay: boolean } | null {
  const v = value.trim()
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (d || params.VALUE === 'DATE') {
    const m = d ?? /^(\d{4})(\d{2})(\d{2})/.exec(v)
    if (!m) return null
    return { at: zonedToUtc(`${m[1]}-${m[2]}-${m[3]}`, '00:00', defaultTz), allDay: true }
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v)
  if (!t) return null
  const [, y, mo, da, h, mi, s, z] = t
  if (z) return { at: new Date(Date.UTC(+y!, +mo! - 1, +da!, +h!, +mi!, +s!)), allDay: false }
  const tz = validTz(params.TZID) ?? defaultTz
  const at = zonedToUtc(`${y}-${mo}-${da}`, `${h}:${mi}`, tz)
  return { at: new Date(at.getTime() + +s! * 1000), allDay: false }
}

function validTz(tz: string | undefined): string | null {
  if (!tz) return null
  const name = tz.replace(/^\/[^/]*\/[^/]*\//, '') // "/mozilla.org/20050126_1/America/New_York"
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return name
  } catch {
    return WINDOWS_TZ[name] ?? null
  }
}

/** Outlook writes Windows zone names. */
const WINDOWS_TZ: Record<string, string> = {
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  UTC: 'UTC',
}

/** PT1H30M, P1D, -PT15M and the like, in milliseconds. */
export function parseIcsDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim())
  if (!m) return null
  const [, sign, w, d, h, mi, s] = m
  const ms = ((+(w ?? 0) * 7 + +(d ?? 0)) * 86_400 + +(h ?? 0) * 3600 + +(mi ?? 0) * 60 + +(s ?? 0)) * 1000
  return sign === '-' ? -ms : ms
}

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const MAX_OCCURRENCES = 2000

type RawEvent = { props: Prop[] }

/**
 * Busy blocks between `from` and `to` from an iCalendar file. Free (TRANSP:TRANSPARENT) and cancelled
 * events are skipped; all-day events count as busy only when `allDayBusy` is set, because most people use
 * them for birthdays and reminders rather than real time away.
 */
export function parseBusy(text: string, opts: { from: Date; to: Date; tz?: string; allDayBusy?: boolean; maxBlocks?: number }): BusyBlock[] {
  const tz = opts.tz ?? 'America/New_York'
  const lines = unfold(text)
  const events: RawEvent[] = []
  let cur: RawEvent | null = null
  let depth = 0 // nested components inside VEVENT (VALARM)
  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line) continue
    if (line === 'BEGIN:VEVENT') {
      cur = { props: [] }
      depth = 0
      continue
    }
    if (!cur) continue
    if (line === 'END:VEVENT') {
      events.push(cur)
      cur = null
      continue
    }
    if (line.startsWith('BEGIN:')) depth++
    else if (line.startsWith('END:')) depth--
    else if (depth === 0) {
      const p = parseLine(line)
      if (p) cur.props.push(p)
    }
  }

  // Edits to one occurrence of a repeating event arrive as their own VEVENT with RECURRENCE-ID.
  const overridden = new Map<string, Set<number>>()
  for (const e of events) {
    const uid = e.props.find((p) => p.name === 'UID')?.value
    const rid = e.props.find((p) => p.name === 'RECURRENCE-ID')
    if (!uid || !rid) continue
    const t = parseIcsTime(rid.value, rid.params, tz)
    if (!t) continue
    if (!overridden.has(uid)) overridden.set(uid, new Set())
    overridden.get(uid)!.add(t.at.getTime())
  }

  const out: BusyBlock[] = []
  const max = opts.maxBlocks ?? 5000
  const fromMs = opts.from.getTime()
  const toMs = opts.to.getTime()
  for (const e of events) {
    const get = (n: string) => e.props.find((p) => p.name === n)
    if (get('STATUS')?.value.toUpperCase() === 'CANCELLED') continue
    if (get('TRANSP')?.value.toUpperCase() === 'TRANSPARENT') continue
    const ds = get('DTSTART')
    if (!ds) continue
    const start = parseIcsTime(ds.value, ds.params, tz)
    if (!start) continue
    if (start.allDay && !opts.allDayBusy) continue
    let lengthMs: number
    const de = get('DTEND')
    const du = get('DURATION')
    if (de) {
      const end = parseIcsTime(de.value, de.params, tz)
      if (!end) continue
      lengthMs = end.at.getTime() - start.at.getTime()
    } else if (du) {
      lengthMs = parseIcsDuration(du.value) ?? 0
    } else {
      lengthMs = start.allDay ? 86_400_000 : 0
    }
    if (lengthMs <= 0) continue

    const rrule = get('RRULE')
    const isOverride = Boolean(get('RECURRENCE-ID'))
    const uid = get('UID')?.value ?? ''
    const skip = new Set<number>(overridden.get(uid) ?? [])
    for (const ex of e.props.filter((p) => p.name === 'EXDATE')) {
      for (const v of ex.value.split(',')) {
        const t = parseIcsTime(v, ex.params, tz)
        if (t) skip.add(t.at.getTime())
      }
    }
    const starts = rrule && !isOverride ? expandRule(rrule.value, start.at, tz, toMs) : [start.at]
    for (const s of starts) {
      if (skip.has(s.getTime()) && !isOverride) continue
      const end = s.getTime() + lengthMs
      if (end <= fromMs || s.getTime() >= toMs) continue
      out.push({ start: s, end: new Date(end) })
      if (out.length >= max) break
    }
    if (out.length >= max) break
  }
  return mergeBusy(out)
}

/** Occurrence starts of a repeating event up to `untilMs`, keeping the local wall-clock time across DST. */
function expandRule(rule: string, first: Date, tz: string, untilMs: number): Date[] {
  const r: Record<string, string> = {}
  for (const part of rule.split(';')) {
    const [k, v] = part.split('=')
    if (k && v) r[k.toUpperCase()] = v
  }
  const freq = r.FREQ
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY') return [first]
  const interval = Math.max(1, Number(r.INTERVAL ?? 1) || 1)
  const count = r.COUNT ? Number(r.COUNT) : Infinity
  const until = r.UNTIL ? (parseIcsTime(r.UNTIL, {}, tz)?.at.getTime() ?? untilMs) : untilMs
  const end = Math.min(until, untilMs)
  const local = wallClock(first, tz)
  const byDay = r.BYDAY ? r.BYDAY.split(',').map((d) => DAY_CODES.indexOf(d.slice(-2))).filter((d) => d >= 0) : null
  const out: Date[] = []
  let n = 0
  const push = (date: string) => {
    const at = zonedToUtc(date, local.time, tz)
    const t = new Date(at.getTime() + local.seconds * 1000)
    if (t.getTime() < first.getTime()) return true
    if (t.getTime() > end || n >= count) return false
    out.push(t)
    n++
    return out.length < MAX_OCCURRENCES
  }
  if (freq === 'DAILY') {
    for (let i = 0; ; i += interval) if (!push(shiftDate(local.date, i))) break
  } else if (freq === 'WEEKLY') {
    const days = byDay?.length ? [...byDay].sort((a, b) => a - b) : [dayOf(local.date)]
    const weekStart = shiftDate(local.date, -dayOf(local.date)) // Sunday of the first week
    outer: for (let w = 0; ; w += interval) {
      for (const d of days) {
        const date = shiftDate(weekStart, w * 7 + d)
        if (date < local.date) continue
        if (!push(date)) break outer
      }
      if (zonedToUtc(shiftDate(weekStart, w * 7), '00:00', tz).getTime() > end) break
    }
  } else {
    const [y, m, d] = local.date.split('-').map(Number) as [number, number, number]
    for (let i = 0; ; i += interval) {
      const mm = m - 1 + i
      const yy = y + Math.floor(mm / 12)
      const mo = (mm % 12) + 1
      const date = `${yy}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      if (new Date(Date.UTC(yy, mo - 1, d)).getUTCMonth() !== mo - 1) {
        if (zonedToUtc(date.slice(0, 8) + '01', '00:00', tz).getTime() > end) break
        continue // no such day this month (the 31st)
      }
      if (!push(date)) break
    }
  }
  return out
}

function wallClock(d: Date, tz: string): { date: string; time: string; seconds: number } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, seconds: Number(p.second) }
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

function dayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** Sorted, with overlapping and touching blocks joined. */
export function mergeBusy(blocks: readonly BusyBlock[]): BusyBlock[] {
  const s = [...blocks].sort((a, b) => a.start.getTime() - b.start.getTime())
  const out: BusyBlock[] = []
  for (const b of s) {
    const last = out.at(-1)
    if (last && b.start.getTime() <= last.end.getTime()) {
      if (b.end.getTime() > last.end.getTime()) last.end = new Date(b.end.getTime())
    } else out.push({ start: new Date(b.start.getTime()), end: new Date(b.end.getTime()) })
  }
  return out
}
