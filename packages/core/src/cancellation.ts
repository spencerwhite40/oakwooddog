import type { Config } from '@opc/config'
import { percentFloor, percentHalfUp } from './money'
import { hoursUntil } from './time'

export type NeverChargedReason =
  | 'walker_no_show'
  | 'unclaimed_auto_cancel'
  | 'weather_hold'
  | 'outage'
  | 'company_caused'

export type CancelFee = {
  feeCents: number
  remainderCents: number
  pct: number
  band: 'free' | 'late' | 'very_late' | 'owner_no_show' | 'never_charged'
}

/**
 * E2. Owner cancellation fee. The fee base is the full customer price, surcharges included.
 * Hours run from the moment of cancellation to the scheduled start.
 */
export function ownerCancelFee(
  shift: { customerPriceCents: number; start: Date },
  now: Date,
  cfg: Config,
  opts: { ownerNoShow?: boolean; neverCharged?: NeverChargedReason } = {},
): CancelFee {
  const price = shift.customerPriceCents
  if (opts.neverCharged) return { feeCents: 0, remainderCents: price, pct: 0, band: 'never_charged' }
  if (opts.ownerNoShow) {
    const fee = percentHalfUp(price, cfg.cancellation.ownerNoShowFeePct)
    return { feeCents: fee, remainderCents: price - fee, pct: cfg.cancellation.ownerNoShowFeePct, band: 'owner_no_show' }
  }
  const h = hoursUntil(shift.start, now)
  if (h >= cfg.cancellation.freeHours) return { feeCents: 0, remainderCents: price, pct: 0, band: 'free' }
  const veryLate = h < cfg.cancellation.veryLateHours
  const pct = veryLate ? cfg.cancellation.veryLateFeePct : cfg.cancellation.lateFeePct
  const fee = percentHalfUp(price, pct)
  return { feeCents: fee, remainderCents: price - fee, pct, band: veryLate ? 'very_late' : 'late' }
}

/** E11. Removing dogs inside 24 hours is charged the same E2 percentage on the removed dogs' price. */
export function dogRemovalFee(removedDogsPriceCents: number, start: Date, now: Date, cfg: Config): number {
  const fee = ownerCancelFee({ customerPriceCents: removedDogsPriceCents, start }, now, cfg)
  return fee.feeCents
}

/** E10. Walker bonus when an owner cancels a claimed shift and a fee is charged: min($5, 25% of fee, rounded down). */
export function walkerCancelBonus(feeCents: number, cfg: Config): number {
  if (feeCents <= 0) return 0
  return Math.min(cfg.cancellation.walkerCancelBonusCents, percentFloor(feeCents, cfg.cancellation.walkerCancelBonusMaxPctOfFee))
}
