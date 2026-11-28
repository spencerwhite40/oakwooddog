'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { ADMIN_ROLES, CONFIRM_WORD } from './adminRecordsTypes'
import { fail, issuesToFields, type ActionResult } from './adminTypes'
import { newInviteToken, sendAdminInvite } from './invites'

/**
 * D-17 team actions. Only the business owner changes the team; the SQL functions in 0020 enforce that, keep at
 * least one admin and one business owner, refuse self-removal, and write the audit rows.
 */

const uuid = z.string().uuid('Reload and try again')
const role = z.enum(ADMIN_ROLES, { message: 'Pick a role' })

/** Invite by email: a pending invite row (token stored hashed) and the email with the link. */
export async function inviteAdmin(raw: unknown): Promise<ActionResult<{ inviteId: string }>> {
  const s = await requireAdmin()
  const v = z.object({ email: z.string().trim().toLowerCase().email('Enter an email address'), role }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const t = newInviteToken()
  const r = await withUser(s.userId, (c) => rpc<{ invite_id: string }>(c, 'admin_invite_admin', [v.data.email, v.data.role, t.hash, t.expiresAt]))
  if (!r.ok) return fail(r.message, r.code === 'ALREADY_ADMIN' || r.code === 'INVALID_INPUT' ? { email: r.message } : undefined)
  await sendAdminInvite({ to: v.data.email, role: v.data.role, inviter: s.firstName ?? s.email ?? 'The Oakwood team', token: t.token, expiresAt: t.expiresAt })
  revalidatePath('/admin/team')
  return { ok: true, data: { inviteId: r.data.invite_id } }
}

export async function revokeInvite(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ inviteId: uuid }).safeParse(raw)
  if (!v.success) return fail('Reload and try again.')
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_revoke_invite', [v.data.inviteId]))
  if (!r.ok) return fail(r.message)
  revalidatePath('/admin/team')
  return { ok: true }
}

export async function setAdminRole(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ userId: uuid, role }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_set_admin_role', [v.data.userId, v.data.role, null]))
  if (!r.ok) return fail(r.message, { role: r.message })
  revalidatePath('/admin/team')
  return { ok: true }
}

/** P-25: removal needs a reason and the typed word. Never yourself, never the last admin or business owner. */
export async function removeAdmin(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ userId: uuid, reason: z.string().trim().min(3, 'Say why, in a few words').max(500), confirm: z.string().trim() }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  if (v.data.userId === s.userId) return fail('You cannot remove yourself.')
  if (v.data.confirm !== CONFIRM_WORD.remove) return fail(`Type ${CONFIRM_WORD.remove} to confirm.`, { confirm: `Type ${CONFIRM_WORD.remove} to confirm` })
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_remove_admin', [v.data.userId, v.data.reason, v.data.confirm]))
  if (!r.ok) return fail(r.message, r.code === 'CONFIRMATION_REQUIRED' ? { confirm: r.message } : undefined)
  revalidatePath('/admin/team')
  return { ok: true }
}
