/** E9. Credit ledger math. The ledger itself is append-only in Postgres. */
import { divHalfUp } from './money'

export const creditReasons = [
  'walker_no_show',
  'unclaimed_cancel',
  'weather_hold',
  'outage',
  'short_walk',
  'owner_cancel_remainder',
  'goodwill',
  'admin_adjust',
  'applied_to_order',
  'refunded_to_card',
  'account_close_refund',
  'reversal',
] as const
export type CreditReason = (typeof creditReasons)[number]

export type LedgerRow = { deltaCents: number; reason: CreditReason }

export function balance(rows: readonly LedgerRow[]): number {
  return rows.reduce((b, r) => b + r.deltaCents, 0)
}

/** Step 5: apply = min(balance, due). Returns what the card must cover. */
export function applyCredit(balanceCents: number, dueCents: number): { appliedCents: number; cardCents: number } {
  const appliedCents = Math.max(0, Math.min(balanceCents, dueCents))
  return { appliedCents, cardCents: dueCents - appliedCents }
}

/** Step 3: price × missing minutes ÷ scheduled minutes, half up. Zero unless under 80% of scheduled minutes. */
export function shortWalkCredit(priceCents: number, actualMin: number, scheduledMin: number): number {
  if (scheduledMin <= 0 || actualMin >= scheduledMin * 0.8) return 0
  const missing = Math.max(0, Math.round(scheduledMin - actualMin))
  return divHalfUp(priceCents * missing, scheduledMin)
}

export function isShortWalk(actualMin: number, scheduledMin: number): boolean {
  return scheduledMin > 0 && actualMin < scheduledMin * 0.8
}

/**
 * Step 6: refunding an order paid partly by credit. The credit share returns to the ledger and the
 * card share to the card, proportionally, with the card share never above what the card paid.
 */
export function splitRefund(refundCents: number, paid: { creditCents: number; cardCents: number }): { toCreditCents: number; toCardCents: number } {
  const total = paid.creditCents + paid.cardCents
  if (refundCents > total) throw new Error('REFUND_EXCEEDS_PAID')
  if (total === 0) return { toCreditCents: 0, toCardCents: 0 }
  const toCreditCents = Math.min(paid.creditCents, divHalfUp(refundCents * paid.creditCents, total))
  const toCardCents = Math.min(paid.cardCents, refundCents - toCreditCents)
  return { toCreditCents: refundCents - toCardCents, toCardCents }
}

/** Step 7: unused credit refunded to the card on close, up to what the card paid in total. */
export function closeOutRefund(balanceCents: number, totalPaidByCardCents: number): { refundCents: number; excessCents: number } {
  const refundCents = Math.max(0, Math.min(balanceCents, totalPaidByCardCents))
  return { refundCents, excessCents: Math.max(0, balanceCents - refundCents) }
}

/** Step 9: grants above the threshold need a typed confirmation. */
export function grantNeedsConfirmation(amountCents: number, thresholdCents: number): boolean {
  return Math.abs(amountCents) > thresholdCents
}
