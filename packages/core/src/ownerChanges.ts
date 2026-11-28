/**
 * WP-3.15: what an owner's cancel or reschedule does with money (E2, E9 steps 4 and 6, E10 step 3, E11).
 * Pure functions; the web server runs them inside one transaction and writes the rows.
 */
import type { Config } from '@opc/config'
import { ownerCancelFee, walkerCancelBonus, type CancelFee } from './cancellation'
import { splitRefund } from './credits'
import { divHalfUp } from './money'
import { hoursUntil } from './time'

export type ReturnChoice = 'credit' | 'card'

/** What the owner paid for one visit, split between credit and card. */
export type VisitPaid = { creditCents: number; cardCents: number }

/**
 * The share of an order that paid for one visit. A one-off order is one visit; a plan week spreads its
 * credit and card parts over its visits by price. The card share never exceeds what can still be refunded.
 */
export function visitShare(order: { amountCents: number; creditCents: number; cardCents: number; cardRefundableCents: number }, visitPriceCents: number): VisitPaid {
  const price = Math.max(0, visitPriceCents)
  if (order.amountCents <= 0 || price === 0) return { creditCents: 0, cardCents: 0 }
  const paid = Math.min(price, order.creditCents + order.cardCents)
  const card = Math.min(order.cardRefundableCents, order.cardCents, paid, divHalfUp(order.cardCents * price, order.amountCents))
  return { creditCents: Math.max(0, paid - card), cardCents: Math.max(0, card) }
}

export type CancelOutcome = CancelFee & {
  /** Returned to the ledger as credit. Never more than was paid for the visit, less the fee. */
  toCreditCents: number
  /** Refunded to the original card. */
  toCardCents: number
  /** The walker's cancellation pay (E10 step 3); zero unless the walk was claimed and a fee is kept. */
  walkerBonusCents: number
  /** The most that could go back to the card for this visit. */
  cardAvailableCents: number
}

/**
 * E2 fee, then the remainder back as credit (default) or to the card. With the card choice, the part paid by
 * credit still returns as credit and the card part returns to the card (E9 step 6).
 */
export function cancelOutcome(
  a: { priceCents: number; start: Date; now: Date; paid: VisitPaid; choice: ReturnChoice; walkerClaimed: boolean },
  cfg: Config,
): CancelOutcome {
  const fee = ownerCancelFee({ customerPriceCents: a.priceCents, start: a.start }, a.now, cfg)
  const paidTotal = a.paid.creditCents + a.paid.cardCents
  let toCardCents = 0
  if (a.choice === 'card' && fee.remainderCents > 0 && a.paid.cardCents > 0 && paidTotal > 0) {
    toCardCents = splitRefund(Math.min(fee.remainderCents, paidTotal), a.paid).toCardCents
  }
  const cardAvailableCents = paidTotal > 0 && fee.remainderCents > 0 ? splitRefund(Math.min(fee.remainderCents, paidTotal), a.paid).toCardCents : 0
  return {
    ...fee,
    toCardCents,
    toCreditCents: Math.max(0, Math.min(fee.remainderCents, paidTotal) - toCardCents),
    walkerBonusCents: a.walkerClaimed ? walkerCancelBonus(fee.feeCents, cfg) : 0,
    cardAvailableCents,
  }
}

export type RescheduleOutcome = {
  /** 24 or more hours before the original start: no fee. */
  free: boolean
  /** The E2 fee kept for the original time (under 24 hours). */
  feeCents: number
  pct: number
  /** New price minus what stays paid for the visit: above zero is charged, below zero is credited. */
  differenceCents: number
}

/**
 * E11 step 1. At 24 or more hours the price is quoted again for the new time and the difference is charged or
 * credited. Under 24 hours it is the E2 fee for the original time plus a new booking: the old price less the
 * fee counts toward the new one.
 */
export function rescheduleOutcome(a: { oldPriceCents: number; oldStart: Date; newPriceCents: number; now: Date }, cfg: Config): RescheduleOutcome {
  const free = hoursUntil(a.oldStart, a.now) >= cfg.cancellation.freeHours
  const fee = free ? { feeCents: 0, pct: 0 } : ownerCancelFee({ customerPriceCents: a.oldPriceCents, start: a.oldStart }, a.now, cfg)
  return { free, feeCents: fee.feeCents, pct: fee.pct, differenceCents: a.newPriceCents - (a.oldPriceCents - fee.feeCents) }
}

/** Words for the E2 tier, for P-02. */
export function cancelTierWords(band: CancelFee['band'], cfg: Config): string {
  switch (band) {
    case 'free':
      return `Free: ${cfg.cancellation.freeHours} or more hours before the walk`
    case 'late':
      return `${cfg.cancellation.lateFeePct}% fee: under ${cfg.cancellation.freeHours} hours before the walk`
    case 'very_late':
      return `${cfg.cancellation.veryLateFeePct}% fee: under ${cfg.cancellation.veryLateHours} hours before the walk`
    case 'owner_no_show':
      return `${cfg.cancellation.ownerNoShowFeePct}% fee: no one was home at the door`
    default:
      return 'No charge'
  }
}
