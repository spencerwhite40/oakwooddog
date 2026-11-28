import type { Config, ServiceCode } from '@opc/config'
import { ErrorCode, err, ok, type Result } from './errors'
import { percentHalfUp } from './money'
import { hoursUntil, isHoliday } from './time'

export type Tier = 'one_off' | 'recurring'

export type Promotion = { kind: 'percent'; value: number } | { kind: 'amount'; cents: number }

export type QuoteInput = {
  service: ServiceCode
  tier: Tier
  dogCount: number
  start: Date
  distanceMiles: number
  promotion: Promotion | null
  now: Date
  /** YYYY-MM-DD local dates. */
  holidays: readonly string[]
  /** True when this visit belongs to a recurring plan. Recurring tier needs it (E1 step 6). */
  forPlan?: boolean
}

export type Quote = {
  service: ServiceCode
  tier: Tier
  dogCount: number
  minutes: number
  baseCents: number
  extraDogCents: number
  baseTotalCents: number
  promotionCents: number
  discountedBaseCents: number
  sameDayCents: number
  holidayCents: number
  outOfAreaCents: number
  surchargesCents: number
  customerPriceCents: number
  sameDay: boolean
  holiday: boolean
  outOfArea: boolean
}

/** E1. Quote a single visit. All components are returned for the UI and invoices. */
export function quoteVisit(input: QuoteInput, cfg: Config): Result<Quote> {
  const svc = cfg.prices[input.service]
  if (!svc) return err(ErrorCode.INVALID_INPUT, 'Unknown service')
  if (!Number.isInteger(input.dogCount) || input.dogCount < 1) return err(ErrorCode.INVALID_INPUT, 'At least one dog is needed')
  if (input.dogCount > svc.maxDogs) return err(ErrorCode.TOO_MANY_DOGS, `This visit takes up to ${svc.maxDogs} dogs`)
  if (input.tier === 'recurring' && !input.forPlan) {
    return err(ErrorCode.INVALID_INPUT, 'Plan prices apply to plan visits only')
  }

  const recurring = input.tier === 'recurring'
  const baseCents = recurring ? svc.recurring : svc.oneOff
  const extraDogCents = recurring ? svc.extraDogRecurring : svc.extraDogOneOff
  const baseTotalCents = baseCents + extraDogCents * (input.dogCount - 1)

  let promotionCents = 0
  if (input.promotion) {
    if (input.promotion.kind === 'percent') {
      const pct = Math.min(100, Math.max(0, input.promotion.value))
      promotionCents = percentHalfUp(baseTotalCents, pct)
    } else {
      promotionCents = Math.max(0, input.promotion.cents)
    }
    promotionCents = Math.min(promotionCents, baseTotalCents)
  }
  const discountedBaseCents = baseTotalCents - promotionCents

  const sameDay = hoursUntil(input.start, input.now) < cfg.surcharges.sameDayHours
  const holiday = isHoliday(input.start, input.holidays, cfg.timezone)
  const outOfArea = input.distanceMiles > cfg.surcharges.serviceAreaMiles
  const sameDayCents = sameDay ? cfg.surcharges.sameDayCents : 0
  const holidayCents = holiday ? cfg.surcharges.holidayCents : 0
  const outOfAreaCents = outOfArea ? cfg.surcharges.outOfAreaCents : 0
  const surchargesCents = sameDayCents + holidayCents + outOfAreaCents

  return ok({
    service: input.service,
    tier: input.tier,
    dogCount: input.dogCount,
    minutes: svc.minutes,
    baseCents,
    extraDogCents,
    baseTotalCents,
    promotionCents,
    discountedBaseCents,
    sameDayCents,
    holidayCents,
    outOfAreaCents,
    surchargesCents,
    customerPriceCents: discountedBaseCents + surchargesCents,
    sameDay,
    holiday,
    outOfArea,
  })
}

/** Price of the dogs beyond the first, used for E11 dog removals. */
export function extraDogPrice(service: ServiceCode, tier: Tier, removedDogs: number, cfg: Config): number {
  const svc = cfg.prices[service]
  return (tier === 'recurring' ? svc.extraDogRecurring : svc.extraDogOneOff) * removedDogs
}
