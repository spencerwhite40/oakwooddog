'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { zonedToUtc } from '@opc/core'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { sendMail } from '@/lib/mail'
import { BACKGROUND_RESULTS, CONFIRM_WORD } from './adminRecordsTypes'
import { fail, issuesToFields, type ActionResult } from './adminTypes'
import { newInviteToken, sendWalkerInvite } from './invites'

/**
 * D-06 walker and application actions. Each one runs as the signed-in admin through a SQL function that checks
 * is_admin() and writes the audit row (0010, 0020). Applicants and walkers hear about decisions by email.
 */

const uuid = z.string().uuid('Reload and try again')
const reason = z.string().trim().min(3, 'Say why, in a few words').max(500)
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Pick a date and time')

const decisionInput = z.discriminatedUnion('decision', [
  z.object({ applicationId: uuid, decision: z.literal('interview'), interviewAt: localDateTime, message: z.string().trim().max(1000).optional() }),
  z.object({ applicationId: uuid, decision: z.literal('approved'), reason, message: z.string().trim().max(1000).optional() }),
  z.object({ applicationId: uuid, decision: z.literal('declined'), reason, message: z.string().trim().min(10, 'Write a short, kind message for the applicant').max(1000) }),
])

const when = (d: Date) => d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Set an interview, approve, or decline an application with a reason and a message to the applicant. */
export async function decideApplication(raw: unknown): Promise<ActionResult<{ invited: boolean; userId: string | null }>> {
  const s = await requireAdmin()
  const v = decisionInput.safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const d = v.data
  const at = d.decision === 'interview' ? zonedToUtc(d.interviewAt.slice(0, 10), d.interviewAt.slice(11, 16)) : null
  const invite = d.decision === 'approved' ? newInviteToken() : null
  const r = await withUser(s.userId, (c) =>
    rpc<{ user_id: string | null; invite_id: string | null; email: string; name: string }>(c, 'admin_decide_application', [
      d.applicationId,
      d.decision,
      d.decision === 'interview' ? 'interview' : d.reason,
      d.message || null,
      at,
      invite?.hash ?? null,
      invite?.expiresAt ?? null,
    ]),
  )
  if (!r.ok) return fail(r.message, r.code === 'REASON_REQUIRED' ? { reason: r.message } : undefined)
  const first = r.data.name.split(' ')[0] || 'there'
  if (d.decision === 'interview' && at) {
    await sendMail({
      to: r.data.email,
      subject: 'Your Oakwood Pet Care walker interview',
      tag: 'walker_interview',
      text: `Hi ${first},\n\nThanks for applying to walk with Oakwood Pet Care. We would like to meet you on ${when(at)}.${d.message ? `\n\n${d.message}` : ''}\n\nReply to this email if that time does not work.\n\nOakwood Pet Care`,
    })
  } else if (d.decision === 'approved' && r.data.invite_id && invite) {
    await sendWalkerInvite({ to: r.data.email, name: r.data.name, token: invite.token, expiresAt: invite.expiresAt, message: d.message || null })
  } else if (d.decision === 'declined') {
    await sendMail({
      to: r.data.email,
      subject: 'Your Oakwood Pet Care walker application',
      tag: 'walker_declined',
      text: `Hi ${first},\n\nThank you for applying to walk with Oakwood Pet Care.\n\n${d.message}\n\nOakwood Pet Care`,
    })
  }
  // An approval of an existing account is emailed by the notification dispatcher (walker_approved).
  revalidatePath('/admin/walkers')
  return { ok: true, data: { invited: !!r.data.invite_id, userId: r.data.user_id } }
}

/** Approve a walker account that is waiting (an account made before its application was decided). */
export async function approveWalkerAccount(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ walkerId: uuid, reason: reason.optional() }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_approve_walker', [v.data.walkerId, v.data.reason || 'approved']))
  if (!r.ok) return fail(r.message)
  revalidatePath('/admin/walkers')
  revalidatePath(`/admin/walkers/${v.data.walkerId}`)
  return { ok: true }
}

/** P-25: suspend with a reason and the typed word. Claimed walks go back on the board. */
export async function suspendWalker(raw: unknown): Promise<ActionResult<{ releasedShifts: number }>> {
  const s = await requireAdmin()
  const v = z.object({ walkerId: uuid, reason, confirm: z.string().trim() }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  if (v.data.confirm !== CONFIRM_WORD.suspend) return fail(`Type ${CONFIRM_WORD.suspend} to confirm.`, { confirm: `Type ${CONFIRM_WORD.suspend} to confirm` })
  const r = await withUser(s.userId, (c) => rpc<{ released_shifts: number }>(c, 'admin_suspend_walker', [v.data.walkerId, v.data.reason, v.data.confirm]))
  if (!r.ok) return fail(r.message, r.code === 'CONFIRMATION_REQUIRED' ? { confirm: r.message } : undefined)
  revalidatePath('/admin/walkers')
  revalidatePath(`/admin/walkers/${v.data.walkerId}`)
  return { ok: true, data: { releasedShifts: r.data.released_shifts } }
}

/** Bring back an inactive walker, with a reason (deactivation is the rule; this is the exception). */
export async function reactivateWalker(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ walkerId: uuid, reason }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_reactivate', [v.data.walkerId, v.data.reason]))
  if (!r.ok) return fail(r.message)
  revalidatePath('/admin/walkers')
  revalidatePath(`/admin/walkers/${v.data.walkerId}`)
  return { ok: true }
}

/** Documents tab: the ID and background check result. */
export async function recordBackgroundCheck(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z
    .object({
      walkerId: uuid,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the date the check ran'),
      result: z.enum(BACKGROUND_RESULTS, { message: 'Pick a result' }),
      note: z.string().trim().max(500).optional(),
    })
    .safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_record_background_check', [v.data.walkerId, v.data.date, v.data.result, v.data.note || null]))
  if (!r.ok) return fail(r.message, r.code === 'INVALID_INPUT' ? { date: r.message } : undefined)
  revalidatePath(`/admin/walkers/${v.data.walkerId}`)
  return { ok: true }
}

/** Standing tab: void a strike (an upheld appeal). Its deduction is waived with it. */
export async function voidStrike(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ walkerId: uuid, strikeId: uuid, reason }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const r = await withUser(s.userId, async (c) => {
    const own = (await c.query(`select 1 from public.strikes where id = $1 and walker_id = $2`, [v.data.strikeId, v.data.walkerId])).rowCount
    if (!own) return { ok: false as const, code: 'NOT_FOUND', message: 'Strike not found' }
    return rpc(c, 'admin_void_strike', [v.data.strikeId, v.data.reason])
  })
  if (!r.ok) return fail(r.message)
  revalidatePath(`/admin/walkers/${v.data.walkerId}`)
  return { ok: true }
}

/** Notes tab. Admins only; the walker never sees them. Audited with the old and new text. */
export async function saveWalkerNotes(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ walkerId: uuid, notes: z.string().max(5000, 'Notes are limited to 5,000 characters') }).safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const ok = await withUser(s.userId, async (c) => {
    const walker = (await c.query(`select 1 from public.profiles where id = $1 and public.is_walker_account(id)`, [v.data.walkerId])).rowCount
    if (!walker) return false
    const before = (await c.query(`select notes from public.walker_admin_notes where walker_id = $1`, [v.data.walkerId])).rows[0]?.notes ?? ''
    const next = v.data.notes.trim()
    if (next === before) return true
    await c.query(
      `insert into public.walker_admin_notes (walker_id, notes, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (walker_id) do update set notes = excluded.notes, updated_by = excluded.updated_by, updated_at = now()`,
      [v.data.walkerId, next, s.userId],
    )
    await c.query(`select public.write_audit('walker_notes', 'profile', $1, $2, $3, null)`, [v.data.walkerId, { notes: before }, { notes: next }])
    return true
  })
  if (!ok) return fail('Walker not found.')
  revalidatePath(`/admin/walkers/${v.data.walkerId}`)
  return { ok: true }
}
