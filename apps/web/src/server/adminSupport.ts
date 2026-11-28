'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { env } from '@/lib/env'
import { rpc, withService, withUser } from '@/lib/db'
import { sendMail } from '@/lib/mail'
import { renderEmail } from '@/emails'
import { ticketRef } from './adminSupportTopics'
import { fail, type ActionResult } from './adminTypes'

const uuid = z.string().uuid()
const body = z.string().trim().min(1, 'Write a message').max(5000, 'Keep it under 5,000 characters')

type Posted = { message_id: string; email: string; name: string | null; subject: string; user_id: string | null }

/**
 * D-10 reply: appended to the ticket and emailed to the sender. The subject carries the ticket reference so a
 * reply by email can be matched back to the ticket.
 */
export async function replyToTicket(ticketId: string, text: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ ticketId: uuid, body }).safeParse({ ticketId, body: text })
  if (!v.success) return fail('Check the highlighted fields.', { body: v.error.issues[0]?.message ?? 'Write a message' })
  const r = await withUser(s.userId, (c) => rpc<Posted>(c, 'admin_support_post', [v.data.ticketId, 'admin', v.data.body]))
  if (!r.ok) return fail(r.message)
  const mail = await renderEmail('support_reply', {
    firstName: r.data.name?.split(' ')[0] ?? null,
    subject: r.data.subject,
    ref: ticketRef(v.data.ticketId),
    reply: v.data.body,
    link: r.data.user_id ? `${env().SITE_URL}/app/help/contact/${v.data.ticketId}` : null,
  })
  const sent = await sendMail({ to: r.data.email, subject: mail.subject, text: mail.text, html: mail.html, tag: 'support_reply' })
  if (sent.ok) {
    // Delivery bookkeeping only; messages have no update policy for admins.
    await withService((c) => c.query(`update public.support_messages set emailed_at = now() where id = $1`, [r.data.message_id]))
  }
  revalidatePath(`/admin/support/${v.data.ticketId}`)
  revalidatePath('/admin/support')
  return sent.ok ? { ok: true } : fail('The reply is saved on the ticket, but the email did not send. Try again in a minute.')
}

/** Internal note: visible to admins only. Row-level security keeps it from the sender. */
export async function addInternalNote(ticketId: string, text: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ ticketId: uuid, body }).safeParse({ ticketId, body: text })
  if (!v.success) return fail('Check the highlighted fields.', { note: v.error.issues[0]?.message ?? 'Write a note' })
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_support_post', [v.data.ticketId, 'internal_note', v.data.body]))
  if (!r.ok) return fail(r.message)
  revalidatePath(`/admin/support/${v.data.ticketId}`)
  return { ok: true }
}

export async function assignTicket(ticketId: string, adminId: string | null): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ ticketId: uuid, adminId: uuid.nullable() }).safeParse({ ticketId, adminId: adminId || null })
  if (!v.success) return fail('Pick an admin.')
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_support_assign', [v.data.ticketId, v.data.adminId]))
  if (!r.ok) return fail(r.message)
  revalidatePath(`/admin/support/${v.data.ticketId}`)
  revalidatePath('/admin/support')
  return { ok: true }
}

export async function setTicketStatus(ticketId: string, status: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = z.object({ ticketId: uuid, status: z.enum(['open', 'waiting', 'resolved']) }).safeParse({ ticketId, status })
  if (!v.success) return fail('Pick a status.')
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_support_set_status', [v.data.ticketId, v.data.status]))
  if (!r.ok) return fail(r.message)
  revalidatePath(`/admin/support/${v.data.ticketId}`)
  revalidatePath('/admin/support')
  return { ok: true }
}
