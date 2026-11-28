/** Reasons an admin can pick when granting credit (E9 step 2 and 9). The rest are written by the system. */
export const ADMIN_CREDIT_REASONS = ['goodwill', 'admin_adjust', 'outage', 'short_walk', 'walker_no_show', 'unclaimed_cancel', 'weather_hold'] as const
export type AdminCreditReason = (typeof ADMIN_CREDIT_REASONS)[number]

export const CREDIT_REASON_LABEL: Record<string, string> = {
  walker_no_show: 'Walker no-show',
  unclaimed_cancel: 'No walker found',
  weather_hold: 'Weather hold',
  outage: 'Outage',
  short_walk: 'Short walk',
  owner_cancel_remainder: 'Cancellation remainder',
  reschedule_difference: 'Reschedule price difference',
  goodwill: 'Goodwill',
  admin_adjust: 'Adjustment',
  applied_to_order: 'Applied to an order',
  refunded_to_card: 'Refunded to card',
  account_close_refund: 'Account close refund',
  reversal: 'Reversal after a failed charge',
  order_refund: 'Order refund to credit',
}
