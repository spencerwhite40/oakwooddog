/**
 * Recurring plan terms (E7 and WP-2.11): what a charge covers, when the next one runs, and what pausing
 * or ending a plan does to the 4-week minimum. Pure functions; the server stores the results.
 *
 * Weeks run Monday to Sunday. `paidThrough` is the Sunday (local date) up to which billing is settled.
 * The charge for the following week runs that Sunday at 18:00 America/New_York.
 */
import type { Config } from '@opc/config'
import { ErrorCode, err, ok, type Result } from './errors'
import { planEndsAt, visitStarts, weekEndSunday, type PlanVisitTemplate } from './billing'
import { addHours, addLocalDays, localDate, zonedToUtc } from './time'

/** Owners can pause a plan for 1 to this many weeks at a time (WP-2.11). */
export const PLAN_MAX_PAUSE_WEEKS = 4
/** No visit is booked sooner than this from now (WP-2.7, also used for the first partial plan week). */
export const BOOKING_LEAD_HOURS = 2
/** The local time on Sunday when the next week is charged (E7 step 2). */
export const BILLING_TIME_LOCAL = '18:00'

export type PlanStatus = 'active' | 'paused' | 'cancelling' | 'ended'
export type PausedReason = 'owner' | 'payment'

export type PlanTermsState = {
  status: PlanStatus
  startedAt: Date
  minEndAt: Date
  /** Sunday, YYYY-MM-DD. */
  paidThrough: string
  pausedUntil: Date | null
  pausedReason: PausedReason | null
  endsAt: Date | null
}

/** The plan's start instant: local midnight of the chosen start date, so the minimum runs 4 weeks from that day. */
export function planStartInstant(startDate: string, tz: string): Date {
  return zonedToUtc(startDate, '00:00', tz)
}

/** Visits of the first partial week: start date through the coming Sunday, none sooner than the booking lead time. */
export function firstWeekVisits(templates: readonly PlanVisitTemplate[], startDate: string, now: Date, tz: string): { from: string; to: string; starts: Date[] } {
  const to = weekEndSunday(startDate)
  return { from: startDate, to, starts: visitStarts(templates, startDate, to, tz, addHours(now, BOOKING_LEAD_HOURS)) }
}

/** The Monday after `paidThrough`, which starts the next week to bill. */
export function nextBillingMonday(paidThrough: string): string {
  return addLocalDays(paidThrough, 1)
}

/** When the charge for the week after `paidThrough` runs: that Sunday at 18:00 local. */
export function nextChargeAt(paidThrough: string, tz: string): Date {
  return zonedToUtc(paidThrough, BILLING_TIME_LOCAL, tz)
}

/** Visits of one billed week (Monday to Sunday), none at or before `notBefore` and, for an ending plan, none from `endsAt` on. */
export function billedWeekVisits(templates: readonly PlanVisitTemplate[], monday: string, tz: string, notBefore: Date, endsAt: Date | null = null): Date[] {
  return visitStarts(templates, monday, addLocalDays(monday, 6), tz, notBefore).filter((s) => !endsAt || s.getTime() < endsAt.getTime())
}

export type WeekDecision =
  | { action: 'wait'; at: Date }
  | { action: 'bill'; monday: string }
  | { action: 'skip_paused'; monday: string }
  | { action: 'resume_and_bill'; monday: string }
  | { action: 'end' }
  | { action: 'none' }

/**
 * What the Sunday job does next for one plan. A payment pause waits for the owner. An owner pause skips
 * weeks that start before `pausedUntil`, then the plan resumes. An ending plan is billed only for weeks
 * that start before its end, then ends.
 */
export function nextWeekDecision(p: PlanTermsState, now: Date, tz: string): WeekDecision {
  if (p.status === 'ended') return { action: 'none' }
  const monday = nextBillingMonday(p.paidThrough)
  const mondayAt = zonedToUtc(monday, '00:00', tz)
  if (p.status === 'cancelling' && p.endsAt && mondayAt.getTime() >= p.endsAt.getTime()) {
    return now.getTime() >= p.endsAt.getTime() ? { action: 'end' } : { action: 'none' }
  }
  if (p.status === 'paused' && p.pausedReason !== 'owner') return { action: 'none' }
  const due = nextChargeAt(p.paidThrough, tz)
  if (now.getTime() < due.getTime()) return { action: 'wait', at: due }
  if (p.status === 'paused') {
    if (p.pausedUntil && p.pausedUntil.getTime() > mondayAt.getTime()) return { action: 'skip_paused', monday }
    return { action: 'resume_and_bill', monday }
  }
  // A plan cancelled while paused keeps its pause: those weeks are skipped, not billed.
  if (p.pausedUntil && p.pausedUntil.getTime() > mondayAt.getTime()) return { action: 'skip_paused', monday }
  return { action: 'bill', monday }
}

export type PausePreview = {
  /** First Monday with no visits. */
  pauseFrom: string
  /** Monday visits start again. */
  resumeOn: string
  pausedUntil: Date
  /** The minimum term moves later by the paused weeks while the plan is inside it. */
  minEndAt: Date
  minEndMoved: boolean
  /** When the next charge runs: the Sunday before visits resume. */
  nextChargeOn: string
}

/**
 * Pause from the first week not yet billed, for 1 to 4 weeks. Weeks already paid keep their visits.
 * Paused weeks do not count toward the 4-week minimum, so inside the minimum it moves later by the pause.
 */
export function previewPause(p: PlanTermsState, weeks: number, tz: string): Result<PausePreview> {
  if (p.status !== 'active') return err(ErrorCode.ILLEGAL_TRANSITION, 'Only an active plan can be paused')
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > PLAN_MAX_PAUSE_WEEKS) {
    return err(ErrorCode.INVALID_INPUT, `Pause for 1 to ${PLAN_MAX_PAUSE_WEEKS} weeks`)
  }
  const pauseFrom = nextBillingMonday(p.paidThrough)
  const resumeOn = addLocalDays(pauseFrom, weeks * 7)
  const pauseStart = zonedToUtc(pauseFrom, '00:00', tz)
  const pausedUntil = zonedToUtc(resumeOn, '00:00', tz)
  const minEndMoved = p.minEndAt.getTime() > pauseStart.getTime()
  const minEndAt = minEndMoved ? new Date(p.minEndAt.getTime() + (pausedUntil.getTime() - pauseStart.getTime())) : p.minEndAt
  return ok({ pauseFrom, resumeOn, pausedUntil, minEndAt, minEndMoved, nextChargeOn: addLocalDays(resumeOn, -1) })
}

export type CancelPreview = {
  endsAt: Date
  /** True when the end date is held back by the 4-week minimum. */
  heldByMinimum: boolean
  inMinimumTerm: boolean
  /** Visits still to be billed and walked after the weeks already paid. */
  remainingBilledVisits: number
  /** Last local date with a visit, or null when nothing more is billed. */
  lastVisitOn: string | null
}

/**
 * E7 step 4: ending a plan sets it to cancelling. It ends at the later of the 4-week minimum and the end of
 * the week already paid. Weeks before the end are still billed.
 */
export function previewCancel(p: PlanTermsState, templates: readonly PlanVisitTemplate[], now: Date, tz: string): Result<CancelPreview> {
  if (p.status !== 'active' && p.status !== 'paused') return err(ErrorCode.ILLEGAL_TRANSITION, 'This plan is already ending')
  const endsAt = planEndsAt(p.minEndAt, p.paidThrough, tz)
  const endOfPaidWeek = zonedToUtc(nextBillingMonday(p.paidThrough), '00:00', tz)
  const pausedUntil = p.status === 'paused' && p.pausedUntil ? p.pausedUntil : null
  const from = pausedUntil && pausedUntil > endOfPaidWeek ? localDate(pausedUntil, tz) : nextBillingMonday(p.paidThrough)
  const remaining =
    endsAt.getTime() > endOfPaidWeek.getTime()
      ? visitStarts(templates, from, localDate(endsAt, tz), tz, new Date(Math.max(now.getTime(), endOfPaidWeek.getTime()) - 1)).filter((s) => s < endsAt)
      : []
  return ok({
    endsAt,
    heldByMinimum: p.minEndAt.getTime() > endOfPaidWeek.getTime(),
    inMinimumTerm: now.getTime() < p.minEndAt.getTime(),
    remainingBilledVisits: remaining.length,
    lastVisitOn: remaining.length ? localDate(remaining[remaining.length - 1]!, tz) : null,
  })
}

/** E7 step 3: after the first failure retry at +24 hours, after the second at +48 hours from the first, then pause. */
export function retryAfterFailure(failureCount: number, firstFailedAt: Date): { retryAt: Date | null; pause: boolean } {
  if (failureCount <= 1) return { retryAt: addHours(firstFailedAt, 24), pause: false }
  if (failureCount === 2) return { retryAt: addHours(firstFailedAt, 48), pause: false }
  return { retryAt: null, pause: true }
}

/** A plan's visits a week must meet the minimum and each slot must be distinct. */
export function checkPlanSlots(templates: readonly (PlanVisitTemplate & { service: string })[], cfg: Config): Result<true> {
  if (templates.length < cfg.recurring.minVisitsPerWeek) {
    return err(ErrorCode.INVALID_INPUT, `A plan needs ${cfg.recurring.minVisitsPerWeek} or more visits a week`)
  }
  const seen = new Set<string>()
  for (const t of templates) {
    const key = `${t.weekday}-${t.startLocalTime}`
    if (seen.has(key)) return err(ErrorCode.INVALID_INPUT, 'Two visits share the same day and time')
    seen.add(key)
  }
  return ok(true)
}
