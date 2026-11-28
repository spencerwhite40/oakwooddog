import 'server-only'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ErrorCode, err, ok, type Result } from '@opc/core'
import { email as emailSchema, uuid } from '@opc/core/schemas'
import { env } from '@/lib/env'
import { rpc, withService, withUser } from '@/lib/db'
import { adminAlertAddress, sendMail } from '@/lib/mail'
import { underLimit } from '@/lib/rateLimit'
import { SUPPORT_TOPICS, topicLabel, ticketRef, type SupportTopic } from './adminSupportTopics'

/**
 * Support tickets (G4, WP-2.13). One path for the public contact form, the owner app's Help page and,
 * later, the walker app: `createTicket` opens the ticket, stores any photos, and emails admin.
 */

export const MAX_PHOTOS = 3
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])

export type TicketInput = {
  /** The signed-in user from the session, or null for the public contact form. Never taken from the request body. */
  userId: string | null
  name?: string | null
  email: string
  topic: string
  subject?: string | null
  message: string
  shiftId?: string | null
  photos?: File[]
}

const ticketSchema = z.object({
  userId: uuid.nullable(),
  name: z.string().trim().max(120).nullish(),
  email: emailSchema,
  topic: z.enum(SUPPORT_TOPICS),
  subject: z.string().trim().max(120).nullish(),
  message: z.string().trim().min(1, 'Write a message').max(5000, 'Keep it under 5,000 characters'),
  shiftId: uuid.nullish(),
})

export type TicketFieldErrors = Partial<Record<'name' | 'email' | 'topic' | 'subject' | 'message' | 'shiftId' | 'photos', string>>
export type CreateTicketResult = { ok: true; ticketId: string } | { ok: false; message: string; fields?: TicketFieldErrors }

export function checkPhotos(files: File[]): string | null {
  const real = files.filter((f) => f && f.size > 0)
  if (real.length > MAX_PHOTOS) return `Attach up to ${MAX_PHOTOS} photos`
  for (const f of real) {
    if (!PHOTO_TYPES.has(f.type)) return 'Photos must be JPEG, PNG, WebP or HEIC'
    if (f.size > MAX_PHOTO_BYTES) return 'Each photo must be under 10 MB'
  }
  return null
}

const storageConfigured = () => Boolean(env().SUPABASE_URL && env().SUPABASE_SERVICE_ROLE_KEY)
const storage = () => createClient(env().SUPABASE_URL!, env().SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }).storage.from('support-files')

/**
 * Saves photos to the private support-files bucket at <ticket_id>/<n>-<name>. Without Supabase keys (local work and
 * tests) only the path is recorded, so the thread shows the file name and nothing leaves the machine.
 */
async function storePhotos(ticketId: string, files: File[]): Promise<Result<string[]>> {
  const real = files.filter((f) => f && f.size > 0)
  const paths: string[] = []
  for (const [i, f] of real.entries()) {
    const safe = f.name.replace(/[^\w.-]+/g, '_').slice(-60) || 'photo'
    const path = `${ticketId}/${Date.now()}-${i + 1}-${safe}`
    if (storageConfigured()) {
      const { error } = await storage().upload(path, Buffer.from(await f.arrayBuffer()), { contentType: f.type, upsert: false })
      if (error) return err(ErrorCode.INTERNAL, 'We could not save a photo. Try again, or send without it.')
    }
    paths.push(path)
  }
  return ok(paths)
}

/** A short-lived link to a ticket photo, or null when storage is not set up. */
export async function photoUrl(path: string): Promise<string | null> {
  if (!storageConfigured()) return null
  const { data } = await storage().createSignedUrl(path, 300)
  return data?.signedUrl ?? null
}

/** Opens a ticket and emails admin. Rate limited per account or email address. */
export async function createTicket(input: TicketInput): Promise<CreateTicketResult> {
  const parsed = ticketSchema.safeParse({ ...input, shiftId: input.shiftId || null, subject: input.subject || null })
  if (!parsed.success) {
    const fields: TicketFieldErrors = {}
    for (const i of parsed.error.issues) {
      const k = String(i.path[0]) as keyof TicketFieldErrors
      fields[k] ??= k === 'email' ? 'Enter a valid email address' : k === 'topic' ? 'Pick a topic' : k === 'shiftId' ? 'Pick a walk from the list' : i.message
    }
    return { ok: false, message: 'Check the highlighted fields.', fields }
  }
  const v = parsed.data
  const photos = input.photos ?? []
  const photoProblem = checkPhotos(photos)
  if (photoProblem) return { ok: false, message: 'Check the highlighted fields.', fields: { photos: photoProblem } }
  if (!(await underLimit('support_ticket', v.userId ?? v.email, 10, 3600))) {
    return { ok: false, message: 'You have sent a lot of messages this hour. Try again later, or email us.' }
  }
  const id = randomUUID()
  const stored = await storePhotos(id, photos)
  if (!stored.ok) return { ok: false, message: stored.message, fields: { photos: stored.message } }
  const subject = v.subject || `${topicLabel(v.topic)}: ${v.message.replace(/\s+/g, ' ').slice(0, 60)}${v.message.length > 60 ? '…' : ''}`
  // Service role: the public form has no session, and a signed-in caller's id comes from the session, never the form.
  const r = await withService((c) => rpc(c, 'support_open_ticket', [id, v.userId, v.name ?? null, v.email, v.topic, subject, v.message, v.shiftId ?? null, stored.data]))
  if (!r.ok) return { ok: false, message: r.message, fields: r.code === 'FORBIDDEN' ? { shiftId: r.message } : undefined }
  const admin = adminAlertAddress()
  if (admin) {
    await sendMail({
      to: admin,
      subject: `New support ticket ${ticketRef(id)}: ${subject}`,
      tag: 'support_new',
      replyTo: v.email,
      text: [
        `${v.name || 'Someone'} (${v.email}) wrote about ${topicLabel(v.topic).toLowerCase()}.`,
        v.shiftId ? `Walk: ${v.shiftId}` : null,
        stored.data.length ? `Photos: ${stored.data.length}` : null,
        '',
        v.message,
        '',
        `Open it: ${env().SITE_URL}/admin/support/${id}`,
      ]
        .filter((l) => l !== null)
        .join('\n'),
    })
  }
  return { ok: true, ticketId: id }
}

export type TicketSummary = { id: string; ref: string; subject: string; topic: SupportTopic; status: string; createdAt: string; lastMessageAt: string; lastSender: string }
export type ThreadMessage = { id: string; sender: 'user' | 'admin' | 'internal_note'; body: string; photos: string[]; createdAt: string; authorName: string | null }
export type TicketThread = TicketSummary & { email: string; name: string | null; shiftId: string | null; messages: ThreadMessage[] }

const summary = (r: Record<string, unknown>): TicketSummary => ({
  id: r.id as string,
  ref: ticketRef(r.id as string),
  subject: r.subject as string,
  topic: r.topic as SupportTopic,
  status: r.status as string,
  createdAt: new Date(r.created_at as string).toISOString(),
  lastMessageAt: new Date(r.last_message_at as string).toISOString(),
  lastSender: r.last_sender as string,
})

/** The signed-in user's own tickets, read under row-level security. */
export async function listMyTickets(userId: string): Promise<TicketSummary[]> {
  return withUser(userId, async (c) =>
    (await c.query(`select id, subject, topic, status::text, created_at, last_message_at, last_sender from public.support_tickets order by last_message_at desc limit 50`)).rows.map(summary),
  )
}

/**
 * One of the user's tickets with its thread. Row-level security returns nothing for someone else's ticket and
 * never returns internal notes to the sender; the filter below repeats that rule so a policy change cannot leak one.
 */
export async function loadMyTicket(userId: string, ticketId: string): Promise<TicketThread | null> {
  if (!uuid.safeParse(ticketId).success) return null
  return withUser(userId, async (c) => {
    const t = (await c.query(`select * from public.support_tickets where id = $1`, [ticketId])).rows[0]
    if (!t) return null
    const msgs = (
      await c.query(
        `select m.id, m.sender, m.body, m.photo_paths, m.created_at, case when m.sender = 'admin' then 'Oakwood Pet Care' else null end as author
         from public.support_messages m where m.ticket_id = $1 and m.sender <> 'internal_note' order by m.created_at, m.id`,
        [ticketId],
      )
    ).rows
    return {
      ...summary(t),
      email: t.email,
      name: t.name,
      shiftId: t.shift_id,
      messages: msgs.map((m) => ({ id: m.id, sender: m.sender, body: m.body, photos: m.photo_paths, createdAt: new Date(m.created_at).toISOString(), authorName: m.author })),
    }
  })
}

/** The sender adds to their ticket (O-17 thread). Admin is emailed so nothing waits unseen. */
export async function replyAsSender(userId: string, ticketId: string, body: string, photos: File[] = []): Promise<CreateTicketResult> {
  const v = z.object({ ticketId: uuid, body: z.string().trim().min(1, 'Write a message').max(5000) }).safeParse({ ticketId, body })
  if (!v.success) return { ok: false, message: 'Check the highlighted fields.', fields: { message: v.error.issues[0]?.message } }
  const photoProblem = checkPhotos(photos)
  if (photoProblem) return { ok: false, message: 'Check the highlighted fields.', fields: { photos: photoProblem } }
  if (!(await underLimit('support_reply', userId, 30, 3600))) return { ok: false, message: 'You have sent a lot of messages this hour. Try again later.' }
  const mine = await loadMyTicket(userId, v.data.ticketId)
  if (!mine) return { ok: false, message: 'Ticket not found.' }
  const stored = await storePhotos(v.data.ticketId, photos)
  if (!stored.ok) return { ok: false, message: stored.message, fields: { photos: stored.message } }
  const r = await withUser(userId, (c) => rpc(c, 'support_user_reply', [v.data.ticketId, v.data.body, stored.data]))
  if (!r.ok) return { ok: false, message: r.message }
  const admin = adminAlertAddress()
  if (admin) {
    await sendMail({
      to: admin,
      subject: `Reply on ${ticketRef(mine.id)}: ${mine.subject}`,
      tag: 'support_user_reply',
      replyTo: mine.email,
      text: `${mine.name || mine.email} replied:\n\n${v.data.body}\n\nOpen it: ${env().SITE_URL}/admin/support/${mine.id}`,
    })
  }
  return { ok: true, ticketId: mine.id }
}
