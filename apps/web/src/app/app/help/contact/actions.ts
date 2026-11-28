'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { createTicket, replyAsSender, type CreateTicketResult } from '@/server/support'

const files = (fd: FormData) => fd.getAll('photos').filter((f): f is File => f instanceof File && f.size > 0)
const text = (fd: FormData, k: string) => {
  const v = fd.get(k)
  return typeof v === 'string' ? v : ''
}

/** O-17 contact form. The sender is the signed-in owner; the form never says who it is from. */
export async function sendHelpMessage(fd: FormData): Promise<CreateTicketResult> {
  const s = await requireRole('owner')
  const profile = await withUser(s.userId, async (c) => (await c.query(`select first_name, last_name, email from public.profiles where id = $1`, [s.userId])).rows[0])
  const email = s.email ?? profile?.email
  if (!email) return { ok: false, message: 'Your account has no email address. Add one in Account first.' }
  const r = await createTicket({
    userId: s.userId,
    name: [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null,
    email,
    topic: text(fd, 'topic'),
    subject: text(fd, 'subject') || null,
    message: text(fd, 'message'),
    shiftId: text(fd, 'shiftId') || null,
    photos: files(fd),
  })
  if (r.ok) revalidatePath('/app/help/contact')
  return r
}

/** O-17 thread reply from the owner. */
export async function replyToMyTicket(ticketId: string, fd: FormData): Promise<CreateTicketResult> {
  const s = await requireRole('owner')
  const r = await replyAsSender(s.userId, ticketId, text(fd, 'message'), files(fd))
  if (r.ok) revalidatePath(`/app/help/contact/${ticketId}`)
  return r
}
