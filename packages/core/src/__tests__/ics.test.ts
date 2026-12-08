import { describe, expect, it } from 'vitest'
import { addToCalendarLinks, buildIcs, icsFold, mergeBusy, parseBusy, parseIcsDuration } from '../ics'

const from = new Date('2026-12-01T00:00:00Z')
const to = new Date('2027-01-31T00:00:00Z')
const cal = (...ev: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...ev, 'END:VCALENDAR'].join('\r\n')
const ev = (...p: string[]) => ['BEGIN:VEVENT', 'UID:x@test', ...p, 'END:VEVENT'].join('\r\n')

describe('buildIcs', () => {
  it('writes a valid calendar with escaped, folded text', () => {
    const out = buildIcs({
      name: 'Oakwood, walks',
      now: new Date('2026-12-08T12:00:00Z'),
      events: [{ uid: 'a@oakwood', start: new Date('2026-12-10T14:00:00Z'), end: new Date('2026-12-10T14:30:00Z'), summary: 'Walk; Biscuit', description: 'Line one\nline two '.repeat(10), alarmMin: 30 }],
    })
    expect(out.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(out).toContain('DTSTART:20261210T140000Z')
    expect(out).toContain('SUMMARY:Walk\\; Biscuit')
    expect(out).toContain('X-WR-CALNAME:Oakwood\\, walks')
    expect(out).toContain('TRIGGER:-PT30M')
    for (const line of out.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    // and it reads back
    expect(parseBusy(out, { from, to })).toEqual([{ start: new Date('2026-12-10T14:00:00Z'), end: new Date('2026-12-10T14:30:00Z') }])
  })
  it('folds by bytes without splitting characters', () => {
    const line = 'SUMMARY:' + 'é'.repeat(60)
    const folded = icsFold(line)
    expect(folded.replace(/\r\n /g, '')).toBe(line)
  })
})

describe('parseBusy', () => {
  it('reads UTC, TZID and floating times', () => {
    const text = cal(
      ev('DTSTART:20261210T150000Z', 'DTEND:20261210T160000Z'),
      ev('DTSTART;TZID=America/New_York:20261211T090000', 'DTEND;TZID=America/New_York:20261211T100000'),
      ev('DTSTART:20261212T090000', 'DURATION:PT45M'),
    )
    const b = parseBusy(text, { from, to })
    expect(b.map((x) => x.start.toISOString())).toEqual(['2026-12-10T15:00:00.000Z', '2026-12-11T14:00:00.000Z', '2026-12-12T14:00:00.000Z'])
    expect(b[2]!.end.toISOString()).toBe('2026-12-12T14:45:00.000Z')
  })
  it('reads Outlook zone names', () => {
    const b = parseBusy(cal(ev('DTSTART;TZID="Eastern Standard Time":20261210T090000', 'DTEND;TZID="Eastern Standard Time":20261210T100000')), { from, to })
    expect(b[0]!.start.toISOString()).toBe('2026-12-10T14:00:00.000Z')
  })
  it('skips free, cancelled and (by default) all-day events', () => {
    const text = cal(
      ev('DTSTART:20261210T150000Z', 'DTEND:20261210T160000Z', 'TRANSP:TRANSPARENT'),
      ev('DTSTART:20261210T170000Z', 'DTEND:20261210T180000Z', 'STATUS:CANCELLED'),
      ev('DTSTART;VALUE=DATE:20261215', 'DTEND;VALUE=DATE:20261216'),
    )
    expect(parseBusy(text, { from, to })).toEqual([])
    expect(parseBusy(text, { from, to, allDayBusy: true })).toHaveLength(1)
  })
  it('expands weekly repeats across daylight saving, with exceptions', () => {
    const text = cal(
      ev(
        'DTSTART;TZID=America/New_York:20270301T090000',
        'DTEND;TZID=America/New_York:20270301T100000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6',
        'EXDATE;TZID=America/New_York:20270303T090000',
      ),
    )
    const b = parseBusy(text, { from: new Date('2027-02-01T00:00:00Z'), to: new Date('2027-04-01T00:00:00Z') })
    expect(b).toHaveLength(5)
    // 9 AM local both before (EST, UTC-5) and after (EDT, UTC-4) the March 14 change
    expect(b[0]!.start.toISOString()).toBe('2027-03-01T14:00:00.000Z')
    expect(b.at(-1)!.start.toISOString()).toBe('2027-03-17T13:00:00.000Z')
  })
  it('expands daily repeats with UNTIL and an edited occurrence', () => {
    const text = cal(
      ev('DTSTART:20261210T150000Z', 'DTEND:20261210T160000Z', 'RRULE:FREQ=DAILY;UNTIL=20261213T235959Z'),
      ['BEGIN:VEVENT', 'UID:x@test', 'RECURRENCE-ID:20261211T150000Z', 'DTSTART:20261211T180000Z', 'DTEND:20261211T190000Z', 'END:VEVENT'].join('\r\n'),
    )
    const b = parseBusy(text, { from, to })
    expect(b.map((x) => x.start.toISOString())).toEqual([
      '2026-12-10T15:00:00.000Z',
      '2026-12-11T18:00:00.000Z',
      '2026-12-12T15:00:00.000Z',
      '2026-12-13T15:00:00.000Z',
    ])
  })
  it('keeps only the window and handles folded lines', () => {
    const text = cal(ev('DTSTART:20261110T150000Z', 'DTEND:20261110T160000Z'), ev('DTSTART:2026121', ' 0T150000Z', 'DTEND:20261210T160000Z'))
    expect(parseBusy(text, { from, to })).toHaveLength(1)
  })
  it('expands monthly repeats and skips missing days', () => {
    const text = cal(ev('DTSTART:20261231T150000Z', 'DTEND:20261231T160000Z', 'RRULE:FREQ=MONTHLY;COUNT=3'))
    const b = parseBusy(text, { from, to: new Date('2027-06-01T00:00:00Z') })
    expect(b.map((x) => x.start.toISOString().slice(0, 10))).toEqual(['2026-12-31', '2027-01-31', '2027-03-31'])
  })
})

describe('helpers', () => {
  it('parses durations', () => {
    expect(parseIcsDuration('PT1H30M')).toBe(5_400_000)
    expect(parseIcsDuration('P1D')).toBe(86_400_000)
    expect(parseIcsDuration('-PT15M')).toBe(-900_000)
    expect(parseIcsDuration('nonsense')).toBeNull()
  })
  it('merges overlapping busy blocks', () => {
    const d = (h: number) => new Date(Date.UTC(2026, 11, 10, h))
    expect(mergeBusy([{ start: d(12), end: d(13) }, { start: d(9), end: d(10) }, { start: d(10), end: d(11) }])).toEqual([
      { start: d(9), end: d(11) },
      { start: d(12), end: d(13) },
    ])
  })
  it('makes Google and Outlook links', () => {
    const l = addToCalendarLinks({ start: new Date('2026-12-10T14:00:00Z'), end: new Date('2026-12-10T14:30:00Z'), summary: 'Dog walk' })
    expect(new URL(l.google).searchParams.get('dates')).toBe('20261210T140000Z/20261210T143000Z')
    expect(new URL(l.outlook).searchParams.get('subject')).toBe('Dog walk')
  })
})
