import type { Quote } from '@opc/core'
import type { PriceLineVariant } from '@opc/ui'

/**
 * G-03 price breakdown lines from a quoteVisit result. Every fee is its own line, in the order of E1, and the
 * same lines become order_lines on the receipt, so what the owner saw is what the owner pays.
 */
export type QuoteLine = { key: string; label: string; cents: number; variant: PriceLineVariant; note?: string }

const SERVICE_NAMES: Record<string, string> = { walk30: '30-minute walk', walk60: '60-minute walk', checkin15: '15-minute check-in', dropin30: 'Drop-in visit', overnight: 'Overnight stay' }

export function serviceName(code: string): string {
  return SERVICE_NAMES[code] ?? code
}

/** Lines that add up to quote.customerPriceCents. Discounts are positive amounts shown as minus. */
export function quoteLines(q: Quote, opts: { promotionCode?: string | null; planPrice?: boolean } = {}): QuoteLine[] {
  const lines: QuoteLine[] = [
    { key: 'base', label: serviceName(q.service), cents: q.baseCents, variant: 'default', note: opts.planPrice || q.tier === 'recurring' ? 'Plan price' : undefined },
  ]
  if (q.dogCount > 1) lines.push({ key: 'extra_dog', label: 'Second dog', cents: q.extraDogCents * (q.dogCount - 1), variant: 'default' })
  if (q.promotionCents > 0) lines.push({ key: 'promotion', label: opts.promotionCode ? `Promotion ${opts.promotionCode.toUpperCase()}` : 'Promotion', cents: q.promotionCents, variant: 'discount' })
  if (q.sameDayCents > 0) lines.push({ key: 'same_day', label: 'Same-day booking', cents: q.sameDayCents, variant: 'default', note: 'Starts in under 12 hours' })
  if (q.holidayCents > 0) lines.push({ key: 'holiday', label: 'Holiday', cents: q.holidayCents, variant: 'default' })
  if (q.outOfAreaCents > 0) lines.push({ key: 'out_of_area', label: 'Outside the service area', cents: q.outOfAreaCents, variant: 'default' })
  return lines
}

/** Signed sum of lines, for checks: discounts and credits subtract. */
export function linesTotal(lines: readonly Pick<QuoteLine, 'cents' | 'variant'>[]): number {
  return lines.reduce((t, l) => t + (l.variant === 'discount' || l.variant === 'credit' ? -l.cents : l.variant === 'total' ? 0 : l.cents), 0)
}

/** Lines with the credit applied and the amount the card pays, for the review and pay steps. */
export function checkoutLines(lines: readonly QuoteLine[], totalCents: number, creditCents: number): QuoteLine[] {
  const out = [...lines, { key: 'subtotal', label: 'Visit total', cents: totalCents, variant: 'total' as const }]
  if (creditCents > 0) out.push({ key: 'credit', label: 'Credit applied', cents: creditCents, variant: 'credit' })
  out.push({ key: 'card', label: creditCents >= totalCents ? 'Charged to your card' : 'To pay by card', cents: totalCents - creditCents, variant: creditCents > 0 ? 'total' : 'default' })
  return creditCents > 0 ? out : out.slice(0, -1)
}
