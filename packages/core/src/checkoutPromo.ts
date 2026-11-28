/** Whether a promotion code applies at checkout (O-02 promo field). quoteVisit applies the discount itself. */
import { ErrorCode, err, ok, type Result } from './errors'
import type { Promotion, Tier } from './pricing'

export type PromotionRecord = {
  id: string
  kind: 'percent' | 'amount_cents'
  value: number
  /** Empty means every service. */
  serviceIds: readonly string[]
  /** Empty means every tier. */
  tiers: readonly string[]
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  redeemedCount: number
  newCustomersOnly: boolean
  active: boolean
}

export type CheckoutPromotionContext = { serviceId: string; tier: Tier; now: Date; isNewCustomer: boolean }

const NOT_VALID = 'That code is not valid for this booking'

export function checkoutPromotion(p: PromotionRecord | null, ctx: CheckoutPromotionContext): Result<{ id: string; promotion: Promotion }> {
  if (!p || !p.active) return err(ErrorCode.INVALID_INPUT, NOT_VALID)
  if (p.startsAt && ctx.now < p.startsAt) return err(ErrorCode.INVALID_INPUT, NOT_VALID)
  if (p.endsAt && ctx.now >= p.endsAt) return err(ErrorCode.INVALID_INPUT, 'That code has ended')
  if (p.maxRedemptions != null && p.redeemedCount >= p.maxRedemptions) return err(ErrorCode.INVALID_INPUT, 'That code has been used up')
  if (p.serviceIds.length && !p.serviceIds.includes(ctx.serviceId)) return err(ErrorCode.INVALID_INPUT, NOT_VALID)
  if (p.tiers.length && !p.tiers.includes(ctx.tier)) return err(ErrorCode.INVALID_INPUT, NOT_VALID)
  if (p.newCustomersOnly && !ctx.isNewCustomer) return err(ErrorCode.INVALID_INPUT, 'That code is for new customers')
  const promotion: Promotion = p.kind === 'percent' ? { kind: 'percent', value: p.value } : { kind: 'amount', cents: p.value }
  return ok({ id: p.id, promotion })
}
