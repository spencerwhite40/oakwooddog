/** Walker standing (W-18) and the release quote shown before a walker lets a walk go (P-13). Pure. */
import type { Config } from '@opc/config'
import { activeStrikeCount, releasePenalty, strikeExpiry, type Strike } from './penalties'
import { hoursUntil } from './time'

export type ReleaseQuote = {
  hoursUntilStart: number
  penalized: boolean
  deductionCents: number
  strike: boolean
  /** A late release is waived if another walker claims the walk at least this many hours before start. */
  waiverHours: number
  /** A weather hold covers the walk, so even a late release is free. */
  weatherHold: boolean
}

export function releaseQuote(start: Date, now: Date, inWeatherHold: boolean, cfg: Config): ReleaseQuote {
  const p = inWeatherHold ? { deductionCents: 0, strike: null } : releasePenalty(start, now, 'walker', cfg)
  return {
    hoursUntilStart: hoursUntil(start, now),
    penalized: p.strike != null,
    deductionCents: p.deductionCents,
    strike: p.strike != null,
    waiverHours: cfg.penalties.waiverHoursBeforeStart,
    weatherHold: inWeatherHold,
  }
}

export type Standing = {
  active: number
  threshold: number
  windowDays: number
  /** How many more strikes inside the window would deactivate the account. */
  remaining: number
  /** When the oldest counting strike stops counting. */
  nextExpiry: Date | null
  level: 'good' | 'warning' | 'final' | 'deactivated'
}

export function standingSummary(strikes: readonly Strike[], now: Date, cfg: Config, deactivated = false): Standing {
  const active = activeStrikeCount(strikes, now, cfg)
  const threshold = cfg.penalties.strikesToDeactivate
  const since = now.getTime() - cfg.penalties.strikeWindowDays * 86_400_000
  const counting = strikes
    .filter((s) => s.voidedAt == null && s.createdAt.getTime() > since && s.createdAt.getTime() <= now.getTime())
    .map((s) => strikeExpiry(s.createdAt, cfg))
    .sort((a, b) => a.getTime() - b.getTime())
  const remaining = Math.max(0, threshold - active)
  return {
    active,
    threshold,
    windowDays: cfg.penalties.strikeWindowDays,
    remaining,
    nextExpiry: counting[0] ?? null,
    level: deactivated ? 'deactivated' : active === 0 ? 'good' : remaining <= 1 ? 'final' : 'warning',
  }
}
