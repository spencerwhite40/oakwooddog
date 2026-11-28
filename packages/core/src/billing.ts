/** E7. Recurring plan billing: weekly in advance, Monday to Sunday, 4 week minimum. */
import type { Config } from '@opc/config'
import { addHours, addLocalDays, localDate, weekdayOf, weekStartMonday, zonedToUtc } from './time'

export type PlanVisitTemplate = { weekday: number; startLocalTime: string }

/** The Sunday that ends the week containing `date` (weeks run Monday to Sunday). */
export function weekEndSunday(date: string): string {
  return addLocalDays(weekStartMonday(date), 6)
}

/** Local dates from `from` to `to` inclusive. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addLocalDays(d, 1)) out.push(d)
  return out
}

/** Visit start instants for a plan between two local dates inclusive, skipping any before `notBefore`. */
export function visitStarts(templates: readonly PlanVisitTemplate[], from: string, to: string, tz: string, notBefore?: Date): Date[] {
  const out: Date[] = []
  for (const d of datesBetween(from, to)) {
    const wd = weekdayOf(d)
    for (const t of templates) {
      if (t.weekday !== wd) continue
      const start = zonedToUtc(d, t.startLocalTime, tz)
      if (!notBefore || start.getTime() > notBefore.getTime()) out.push(start)
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime())
}

/** Step 1: the first charge covers the start date through the coming Sunday. */
export function firstPeriod(startDate: string): { from: string; to: string } {
  return { from: startDate, to: weekEndSunday(startDate) }
}

/** Step 2: the Sunday job bills the following Monday through Sunday. */
export function nextWeekPeriod(now: Date, tz: string): { from: string; to: string } {
  const today = localDate(now, tz)
  const monday = addLocalDays(weekStartMonday(today), 7)
  return { from: monday, to: addLocalDays(monday, 6) }
}

/** Step 4: min_end_at is 4 weeks after start. */
export function minEndAt(startedAt: Date, cfg: Config): Date {
  return new Date(startedAt.getTime() + cfg.recurring.minWeeks * 7 * 86_400_000)
}

/** Step 4: a cancelled plan ends at the later of min_end_at and the end of the paid week. */
export function planEndsAt(minEnd: Date, paidThroughDate: string, tz: string): Date {
  const endOfPaidWeek = zonedToUtc(addLocalDays(paidThroughDate, 1), '00:00', tz)
  return endOfPaidWeek.getTime() > minEnd.getTime() ? endOfPaidWeek : minEnd
}

/** A plan needs at least minVisitsPerWeek visit templates. */
export function planMeetsMinimum(templates: readonly PlanVisitTemplate[], cfg: Config): boolean {
  return templates.length >= cfg.recurring.minVisitsPerWeek
}

/** Step 3: retries after 24 and 48 hours, then the plan pauses. */
export type RetryDecision = { action: 'retry_at'; at: Date } | { action: 'pause' }
export function nextRetry(firstFailedAt: Date, attemptsSoFar: number): RetryDecision {
  if (attemptsSoFar <= 1) return { action: 'retry_at', at: addHours(firstFailedAt, 24) }
  if (attemptsSoFar === 2) return { action: 'retry_at', at: addHours(firstFailedAt, 48) }
  return { action: 'pause' }
}

/** True when `now` is the weekly billing moment window: Sunday 18:00 to 18:59 local. */
export function isBillingWindow(now: Date, tz: string): boolean {
  const d = localDate(now, tz)
  if (weekdayOf(d) !== 0) return false
  const at = zonedToUtc(d, '18:00', tz)
  return now.getTime() >= at.getTime() && now.getTime() < at.getTime() + 3_600_000
}
