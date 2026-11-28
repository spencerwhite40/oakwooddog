import type { ServiceCode } from '@opc/config'
import { ErrorCode, err, ok, type Result } from './errors'
import type { Promotion, Tier } from './pricing'

/** A row of `promotions` (D-19) in core terms. Empty service or tier lists mean "any". */
export type PromotionRule = {
  id: string
  code: string
  name: string
  kind: 'percent' | 'amount_cents'
  /** Percent (1 to 100) or cents. */
  value: number
  services: readonly ServiceCode[]
  tiers: readonly Tier[]
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  redeemedCount: number
  newCustomersOnly: boolean
  active: boolean
}

export type PromotionContext = {
  service: ServiceCode
  tier: Tier
  now: Date
  /** True when the household has no paid order yet. */
  isNewCustomer: boolean
}

export type PromotionStatus = 'scheduled' | 'running' | 'ended' | 'used_up'

/** Where a promotion stands at `now`, for the admin list. */
export function promotionStatus(rule: PromotionRule, now: Date): PromotionStatus {
  if (!rule.active || (rule.endsAt && now >= rule.endsAt)) return 'ended'
  if (rule.maxRedemptions != null && rule.redeemedCount >= rule.maxRedemptions) return 'used_up'
  if (rule.startsAt && now < rule.startsAt) return 'scheduled'
  return 'running'
}

/**
 * Whether a promotion applies to this visit, and the discount to hand to quoteVisit (E1 step 3). Dates are
 * checked against the moment of purchase. The end date is exclusive: at `endsAt` the promotion has ended.
 */
export function checkPromotion(rule: PromotionRule, ctx: PromotionContext): Result<Promotion> {
  const status = promotionStatus(rule, ctx.now)
  if (status === 'ended') return err(ErrorCode.INVALID_INPUT, 'This code has ended.')
  if (status === 'used_up') return err(ErrorCode.INVALID_INPUT, 'This code has been fully used.')
  if (status === 'scheduled') return err(ErrorCode.INVALID_INPUT, 'This code is not active yet.')
  if (rule.services.length > 0 && !rule.services.includes(ctx.service)) return err(ErrorCode.INVALID_INPUT, 'This code does not cover this service.')
  if (rule.tiers.length > 0 && !rule.tiers.includes(ctx.tier)) {
    return err(ErrorCode.INVALID_INPUT, ctx.tier === 'recurring' ? 'This code does not cover plan visits.' : 'This code covers plan visits only.')
  }
  if (rule.newCustomersOnly && !ctx.isNewCustomer) return err(ErrorCode.INVALID_INPUT, 'This code is for new customers.')
  return ok(rule.kind === 'percent' ? { kind: 'percent', value: rule.value } : { kind: 'amount', cents: rule.value })
}

/** Normalise a code the way admin saves it: trimmed, upper case. */
export const normalizePromoCode = (code: string) => code.trim().toUpperCase()
