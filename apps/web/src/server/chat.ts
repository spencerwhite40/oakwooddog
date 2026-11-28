import 'server-only'
import { ErrorCode, err, filterMessage, ok, type Result } from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { withService, withUser } from '@/lib/db'
import { underLimit } from '@/lib/rateLimit'

/**
 * WP-5.5 chat for O-11 (owners) and W-15 (walkers on the web). A thread is made when a walker claims the walk
 * (claim_shift_internal) and closes 24 hours after drop-off, or at once on a release or cancel. The database
 * refuses a message outside that window. Reads run as the user under row-level security, which hides a
 * blocked message from everyone but its sender and admin.
 */

export type ThreadSummary = {
  id: string
  shiftId: string
  myRole: 'owner' | 'walker'
  otherFirstName: string
  walkStart: string
  serviceName: string
  dogNames: string[]
  shiftState: string
  isOpen: boolean
  opensAt: string
  closesAt: string | null
  lastBody: string | null
  lastAt: string | null
  lastMine: boolean
  unread: number
}

export type ChatMessage = { id: string; body: string; mine: boolean; blocked: boolean; blockReason: string | null; at: string }

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null)

function toSummary(r: Record<string, unknown>): ThreadSummary {
  return {
    id: r.thread_id as string,
    shiftId: r.shift_id as string,
    myRole: r.my_role as 'owner' | 'walker',
    otherFirstName: (r.other_first_name as string) ?? (r.my_role === 'owner' ? 'Your walker' : 'The owner'),
    walkStart: iso(r.scheduled_start as Date)!,
    serviceName: r.service_name as string,
    dogNames: (r.dog_names as string[]) ?? [],
    shiftState: r.shift_state as string,
    isOpen: Boolean(r.is_open),
    opensAt: iso(r.opens_at as Date)!,
    closesAt: iso(r.closes_at as Date | null),
    lastBody: (r.last_body as string) ?? null,
    lastAt: iso(r.last_at as Date | null),
    lastMine: Boolean(r.last_mine),
    unread: Number(r.unread ?? 0),
  }
}

export async function listThreads(s: Session): Promise<ThreadSummary[]> {
  return withUser(s.userId, async (c) => (await c.query(`select * from public.chat_threads_mine()`)).rows.map(toSummary))
}

/** For the nav badge and the bell. */
export async function unreadMessages(s: Session): Promise<number> {
  return withUser(s.userId, async (c) => Number((await c.query(`select coalesce(sum(unread), 0)::int n from public.chat_threads_mine()`)).rows[0].n))
}

const idSchema = z.string().uuid()

/** A thread with its messages, newest last; reading it marks it read. Null when it is not the caller's. */
export async function loadThread(s: Session, threadId: string): Promise<{ thread: ThreadSummary; messages: ChatMessage[] } | null> {
  if (!idSchema.safeParse(threadId).success) return null
  return withUser(s.userId, async (c) => {
    const t = (await c.query(`select * from public.chat_threads_mine() where thread_id = $1`, [threadId])).rows[0]
    if (!t) return null
    const rows = (await c.query(`select id, sender_id, body, blocked, block_reason, created_at from public.chat_messages where thread_id = $1 order by created_at, id limit 500`, [threadId])).rows
    await c.query(`select public.chat_mark_read($1)`, [threadId])
    return {
      thread: { ...toSummary(t), unread: 0 },
      messages: rows.map((m) => ({ id: m.id, body: m.body, mine: m.sender_id === s.userId, blocked: m.blocked, blockReason: m.block_reason, at: new Date(m.created_at).toISOString() })),
    }
  })
}

/** The thread for one of the caller's walks, if a walker has claimed it. */
export async function threadForShift(s: Session, shiftId: string): Promise<string | null> {
  if (!idSchema.safeParse(shiftId).success) return null
  return withUser(s.userId, async (c) => (await c.query(`select thread_id from public.chat_threads_mine() where shift_id = $1 limit 1`, [shiftId])).rows[0]?.thread_id ?? null)
}

export const sendInput = z.object({ threadId: z.string().uuid(), body: z.string().trim().min(1, 'Write a message first.').max(2000, 'Keep it under 2000 characters.') })

export type SendResult = Result<{ messageId: string; blocked: boolean; notice: string | null }>

/**
 * Sends a message. The filter runs first: a message with a phone number, email, link or access detail is
 * stored as blocked (admin can see it, the other person cannot) and the sender is told why. The insert is a
 * trusted step through system_chat_send because the sender comes from the session, not the client.
 */
export async function sendMessage(s: Session, raw: unknown): Promise<SendResult> {
  const i = sendInput.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, i.error.issues[0]?.message ?? 'Write a message first.')
  if (!(await underLimit('chat_send', s.userId, 30, 60))) return err(ErrorCode.RATE_LIMITED, 'You are sending a lot of messages. Wait a minute and try again.')
  const f = filterMessage(i.data.body)
  // Service role: chat_messages has no insert policy; system_chat_send checks the sender is in the thread.
  const r = await withService(async (c) => (await c.query(`select public.system_chat_send($1, $2, $3, $4) r`, [s.userId, i.data.threadId, i.data.body, f.allowed ? null : f.reason])).rows[0].r)
  if (!r.ok) {
    if (r.code === 'CHAT_CLOSED') return err(ErrorCode.CHAT_CLOSED, 'This conversation is closed. For help, contact support.')
    if (r.code === 'NOT_FOUND') return err(ErrorCode.NOT_FOUND, 'We could not find that conversation.')
    return err(r.code, r.message)
  }
  return ok({ messageId: r.data.message_id, blocked: r.data.blocked, notice: f.allowed ? null : f.message })
}
