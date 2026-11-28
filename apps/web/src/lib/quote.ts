import type { Config, ServiceCode } from '@opc/config'
import { quoteVisit, type Quote } from '@opc/core'

export type WeeklyInput = { service: ServiceCode; visitsPerWeek: number; dogs: number; outOfArea?: boolean }
export type Weekly = {
  oneOffVisit: Quote
  planVisit: Quote | null
  oneOffWeekCents: number
  planWeekCents: number | null
  savingCents: number
  planAllowed: boolean
}

/**
 * The weekly cost calculator (WP-1.3, G-19). It prices one ordinary visit with the same quoteVisit that
 * checkout uses (booked well ahead, not a holiday), then multiplies by visits a week.
 * A plan price applies only from the plan minimum of visits a week.
 */
export function weeklyQuote(input: WeeklyInput, cfg: Config, now = new Date()): Weekly | { error: string } {
  const visits = Math.max(1, Math.min(7, Math.trunc(input.visitsPerWeek)))
  const start = new Date(now.getTime() + 7 * 24 * 3600_000)
  const base = {
    service: input.service,
    dogCount: input.dogs,
    start,
    now,
    holidays: [] as string[],
    distanceMiles: input.outOfArea ? cfg.surcharges.serviceAreaMiles + 1 : 0,
    promotion: null,
  }
  const one = quoteVisit({ ...base, tier: 'one_off' }, cfg)
  if (!one.ok) return { error: one.message }
  const planAllowed = visits >= cfg.recurring.minVisitsPerWeek
  const plan = planAllowed ? quoteVisit({ ...base, tier: 'recurring', forPlan: true }, cfg) : null
  if (plan && !plan.ok) return { error: plan.message }
  const oneOffWeekCents = one.data.customerPriceCents * visits
  const planWeekCents = plan?.ok ? plan.data.customerPriceCents * visits : null
  return {
    oneOffVisit: one.data,
    planVisit: plan?.ok ? plan.data : null,
    oneOffWeekCents,
    planWeekCents,
    savingCents: planWeekCents == null ? 0 : oneOffWeekCents - planWeekCents,
    planAllowed,
  }
}
