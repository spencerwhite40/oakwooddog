'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { ADMIN_CREDIT_REASONS } from './adminCreditReasons'
import { dollarsToCents, fail, issuesToFields, type ActionResult } from './adminTypes'

const grantInput = z.object({
  householdId: z.string().uuid('Pick a customer'),
  direction: z.enum(['add', 'remove']),
  amount: z.string(),
  reason: z.enum(ADMIN_CREDIT_REASONS),
  note: z.string().trim().min(3, 'Say why, in a few words').max(500),
  confirm: z.string().trim().max(20).optional(),
})
export type GrantCreditInput = z.input<typeof grantInput>

/**
 * P-20 / WP-2.14: grant or adjust a household's credit with a reason. The SQL function enforces the typed
 * confirmation above credits.adminGrantConfirmAboveCents, keeps the balance at zero or more, writes the audit
 * row, and grant_credit queues the credit_issued notification for every positive grant.
 */
export async function grantCredit(input: GrantCreditInput): Promise<ActionResult<{ balanceCents: number }>> {
  const s = await requireAdmin()
  const v = grantInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const cents = dollarsToCents(v.data.amount)
  if (cents === null || cents <= 0 || cents > 100_000_00) return fail('Check the highlighted fields.', { amount: 'Enter an amount like 20 or 12.50' })
  if (v.data.direction === 'remove' && v.data.reason !== 'admin_adjust') {
    return fail('Check the highlighted fields.', { reason: 'Lowering a balance is an adjustment' })
  }
  const delta = v.data.direction === 'remove' ? -cents : cents
  const r = await withUser(s.userId, (c) =>
    rpc<{ balance_cents: number }>(c, 'admin_grant_credit', [v.data.householdId, delta, v.data.reason, v.data.note, v.data.confirm || null]),
  )
  if (!r.ok) {
    if (r.code === 'CONFIRMATION_REQUIRED') return fail(r.message, { confirm: `Type ${(cents / 100).toFixed(2)} to confirm` })
    if (r.code === 'REASON_REQUIRED') return fail(r.message, { note: r.message })
    return fail(r.message, r.message.includes('below zero') ? { amount: r.message } : undefined)
  }
  revalidatePath('/admin/credit')
  revalidatePath(`/admin/customers/${v.data.householdId}`)
  return { ok: true, data: { balanceCents: r.data.balance_cents } }
}
