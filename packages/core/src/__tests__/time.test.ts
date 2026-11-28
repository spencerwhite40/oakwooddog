import { describe, expect, it } from 'vitest'
import {
  addDays, addHours, addLocalDays, defaultHolidays, formatClock, formatDayTime, formatShortDate, hoursUntil, isHoliday,
  localDate, localTime, localWeekday, tzOffsetMinutes, weekStartMonday, weekdayOf, zonedToUtc,
} from '../time'

describe('time', () => {
  it('converts local wall time to UTC across DST', () => {
    expect(zonedToUtc('2026-07-01', '09:00').toISOString()).toBe('2026-07-01T13:00:00.000Z')
    expect(zonedToUtc('2026-12-01', '09:00').toISOString()).toBe('2026-12-01T14:00:00.000Z')
    // spring forward: 2:30 does not exist, moves to 3:30 EDT
    expect(zonedToUtc('2026-03-08', '02:30').toISOString()).toBe('2026-03-08T07:30:00.000Z')
    // fall back: 1:30 happens twice; the first (EDT) is used
    expect(zonedToUtc('2026-11-01', '01:30').toISOString()).toBe('2026-11-01T05:30:00.000Z')
  })

  it('reads local parts', () => {
    const d = new Date('2026-12-25T03:30:00Z')
    expect(localDate(d)).toBe('2026-12-24')
    expect(localTime(d)).toBe('22:30')
    expect(localWeekday(d)).toBe(4)
    expect(tzOffsetMinutes(d)).toBe(-300)
    expect(tzOffsetMinutes(new Date('2026-07-01T12:00:00Z'))).toBe(-240)
  })

  it('does date arithmetic', () => {
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(weekdayOf('2026-11-29')).toBe(0)
    expect(weekStartMonday('2026-11-29')).toBe('2026-11-23')
    expect(weekStartMonday('2026-11-23')).toBe('2026-11-23')
    expect(weekStartMonday('2026-11-26')).toBe('2026-11-23')
    const t = new Date('2026-01-01T00:00:00Z')
    expect(hoursUntil(addHours(t, 5), t)).toBe(5)
    expect(addDays(t, 2).toISOString()).toBe('2026-01-03T00:00:00.000Z')
  })

  it('lists the six default holidays', () => {
    expect(defaultHolidays(2026).map((h) => h.date)).toEqual(['2026-01-01', '2026-05-25', '2026-07-04', '2026-09-07', '2026-11-26', '2026-12-25'])
    expect(defaultHolidays(2027).map((h) => h.date)).toEqual(['2027-01-01', '2027-05-31', '2027-07-04', '2027-09-06', '2027-11-25', '2027-12-25'])
    expect(isHoliday(zonedToUtc('2026-11-26', '10:00'), new Set(['2026-11-26']))).toBe(true)
  })

  it('formats for copy', () => {
    const d = zonedToUtc('2026-12-01', '16:30')
    expect(formatClock(d)).toBe('4:30 p.m.')
    expect(formatClock(zonedToUtc('2026-12-01', '09:00'))).toBe('9 a.m.')
    expect(formatDayTime(d)).toBe('Tuesday at 4:30 p.m.')
    expect(formatShortDate(d)).toBe('Tue, Dec 1')
  })
})
