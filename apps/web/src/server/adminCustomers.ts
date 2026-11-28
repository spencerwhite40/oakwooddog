'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { zonedToUtc } from '@opc/core'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { fail, type ActionResult } from './adminTypes'

const uuid = z.string().uuid()
const note = z.string().trim().max(1000).optional()

const meetGreetInput = z.object({
  householdId: uuid,
  status: z.enum(['none', 'requested', 'scheduled', 'done']),
  at: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v), 'Pick a date and time')
    .optional(),
  note,
})

/**
 * Set a household's meet-and-greet status. The SQL function writes the audit row, moves the matching
 * meet-and-greet request through admin_set_meet_greet_status, and queues the owner's confirmation when scheduled.
 */
export async function setHouseholdMeetGreet(householdId: string, status: string, at?: string, noteText?: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = meetGreetInput.safeParse({ householdId, status, at, note: noteText })
  if (!v.success) return fail('Check the date and status.', { at: v.error.issues[0]?.message ?? 'Check this' })
  const when = v.data.at ? zonedToUtc(v.data.at.slice(0, 10), v.data.at.slice(11, 16)) : null
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_set_household_meet_greet', [v.data.householdId, v.data.status, when, v.data.note || null]))
  if (!r.ok) return fail(r.message, r.code === 'INVALID_INPUT' ? { at: r.message } : undefined)
  revalidatePath(`/admin/customers/${v.data.householdId}`)
  revalidatePath('/admin/meet-greet')
  return { ok: true }
}

/** Mark the home-access test passed (or undo it). Audited by the SQL function. */
export async function setAccessTestPassed(householdId: string, passed: boolean, noteText?: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ householdId: uuid, passed: z.boolean(), note }).safeParse({ householdId, passed, note: noteText })
  if (!v.success) return fail('Something was missing. Reload and try again.')
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_set_access_test', [v.data.householdId, v.data.passed, v.data.note || null]))
  if (!r.ok) return fail(r.message)
  revalidatePath(`/admin/customers/${v.data.householdId}`)
  return { ok: true }
}

/** Internal household notes. Never shown to the owner. Audited with the old and new text. */
export async function saveHouseholdNotes(householdId: string, notes: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ householdId: uuid, notes: z.string().max(5000) }).safeParse({ householdId, notes })
  if (!v.success) return fail('Notes are limited to 5,000 characters.', { notes: 'Notes are limited to 5,000 characters' })
  const ok = await withUser(s.userId, async (c) => {
    const before = (await c.query(`select admin_notes from public.households where id = $1 for update`, [v.data.householdId])).rows[0]
    if (!before) return false
    const next = v.data.notes.trim() || null
    if (next === before.admin_notes) return true
    await c.query(`update public.households set admin_notes = $2 where id = $1`, [v.data.householdId, next])
    await c.query(`select public.write_audit('household_notes', 'household', $1, $2, $3, null)`, [
      v.data.householdId,
      { admin_notes: before.admin_notes },
      { admin_notes: next },
    ])
    return true
  })
  if (!ok) return fail('Household not found.')
  revalidatePath(`/admin/customers/${v.data.householdId}`)
  return { ok: true }
}
