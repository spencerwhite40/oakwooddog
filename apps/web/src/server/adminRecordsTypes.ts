/**
 * Constants and labels shared by the D-06, D-07, D-14, D-16 and D-17 pages and their server actions. Kept out of
 * 'use server' files, which export only async functions, and free of server imports so client forms can use them.
 */

/** P-25: the word an admin types to confirm a destructive act. The SQL functions check the same words. */
export const CONFIRM_WORD = { suspend: 'SUSPEND', remove: 'REMOVE' } as const

export const ADMIN_ROLES = ['owner', 'operations', 'support'] as const
export type AdminRole = (typeof ADMIN_ROLES)[number]
export const ADMIN_ROLE_LABEL: Record<AdminRole, string> = { owner: 'Business owner', operations: 'Operations', support: 'Support' }
export const ADMIN_ROLE_OPTIONS = ADMIN_ROLES.map((r) => ({ value: r, label: ADMIN_ROLE_LABEL[r] }))

export const APPLICATION_STATUS_LABEL: Record<string, string> = { new: 'New', interview: 'Interview set', approved: 'Approved', declined: 'Declined' }

export const BACKGROUND_RESULTS = ['clear', 'review', 'not_clear'] as const
export const BACKGROUND_LABEL: Record<string, string> = { clear: 'Clear', review: 'Needs review', not_clear: 'Not clear' }

export const STRIKE_KIND_LABEL: Record<string, string> = { late_cancel: 'Late release', no_show: 'Missed walk' }

export const DEACTIVATION_LABEL: Record<string, string> = {
  three_strikes: 'Three strikes',
  admin_suspended: 'Suspended by an admin',
  admin_removed: 'Removed from the team',
}

export const ORDER_STATUSES = ['pending', 'paid', 'failed', 'refunded', 'partially_refunded'] as const
export const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  paid: 'Paid',
  failed: 'Failed',
  refunded: 'Refunded',
  partially_refunded: 'Partly refunded',
}
export const ORDER_KIND_LABEL: Record<string, string> = { one_off: 'One walk', plan_week: 'Plan week', fee: 'Fee' }

/** How long an invite link works. */
export const INVITE_DAYS = 7

/** Why a walker cannot claim from the board, in admin words (walker_claim_block codes). */
export const CLAIM_BLOCK_LABEL: Record<string, string> = {
  DEACTIVATED: 'Account is inactive',
  NOT_APPROVED: 'Not approved yet',
  AGREEMENT_REQUIRED: 'Has not signed the current agreement',
  TRAINING_REQUIRED: 'Has not passed the current training',
  FORBIDDEN: 'Not a walker account',
}
