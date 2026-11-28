import type { Config } from '@opc/config'
import { addDays, addMinutes, hoursUntil } from './time'

export type ReleaseReason = 'walker' | 'dog_count_changed' | 'weather_hold' | 'walker_injury' | 'admin'

export type ReleaseOutcome = { deductionCents: number; strike: 'late_cancel' | null }

/** E6. What a walker release costs. */
export function releasePenalty(start: Date, now: Date, reason: ReleaseReason, cfg: Config): ReleaseOutcome {
  if (reason !== 'walker') return { deductionCents: 0, strike: null }
  if (hoursUntil(start, now) >= cfg.penalties.lateCancelHours) return { deductionCents: 0, strike: null }
  return { deductionCents: cfg.penalties.lateCancelCents, strike: 'late_cancel' }
}

/** E6. A late-cancel strike is waived when another walker claims the shift at least 2 hours before start. */
export function qualifiesForReclaimWaiver(start: Date, reclaimedAt: Date, cfg: Config): boolean {
  return hoursUntil(start, reclaimedAt) >= cfg.penalties.waiverHoursBeforeStart
}

/** E6. A claimed shift with no arrival is a no-show once now is past start + grace. */
export function isNoShow(start: Date, arrivedAt: Date | null, now: Date, cfg: Config): boolean {
  return arrivedAt == null && now.getTime() > addMinutes(start, cfg.penalties.noShowGraceMinutes).getTime()
}

export type Strike = { createdAt: Date; voidedAt: Date | null }

export function strikeExpiry(createdAt: Date, cfg: Config): Date {
  return addDays(createdAt, cfg.penalties.strikeWindowDays)
}

/** Strikes that count: not voided and created inside the rolling window. */
export function activeStrikeCount(strikes: readonly Strike[], now: Date, cfg: Config): number {
  const since = now.getTime() - cfg.penalties.strikeWindowDays * 86_400_000
  return strikes.filter((s) => s.voidedAt == null && s.createdAt.getTime() > since && s.createdAt.getTime() <= now.getTime()).length
}

export function shouldDeactivate(strikes: readonly Strike[], now: Date, cfg: Config): boolean {
  return activeStrikeCount(strikes, now, cfg) >= cfg.penalties.strikesToDeactivate
}
