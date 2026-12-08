import 'server-only'
import { ErrorCode, err, ok, type Result } from '@opc/core'
import { z } from 'zod'
import { takesWalks, type Session } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { URGENT_KINDS, waitlistLink } from '@/lib/notify'

/**
 * WP-5.2 owner notifications: the O-19 list, the G-15 bell and the O-15 preferences. The rows are written by
 * the dispatcher (lib/notify.ts) once per outbox row; these reads and updates run as the user under
 * row-level security (notifications_own_read, notifications_own_update, notification_settings_own).
 */

export type NotificationItem = { id: string; kind: string; title: string; body: string; href: string | null; read: boolean; at: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const id = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null)

/** Where a notification opens, from its data. Only paths inside the owner or walker app, built from ids. */
export function linkFor(kind: string, data: Record<string, unknown>, role: 'owner' | 'walker' = 'owner'): string | null {
  const shift = id(data.shift_id)
  const thread = id(data.thread_id)
  if (role === 'walker') {
    if (kind === 'chat_message' && thread) return `/walker/messages?thread=${thread}`
    if (kind === 'payout_sent') return '/walker/earnings'
    if (shift) return `/walker/shifts/${shift}`
    return null
  }
  if (kind === 'chat_message' && thread) return `/app/messages?thread=${thread}`
  if (kind === 'rate_walker' && shift) return `/app/walks/${shift}#rate`
  if (['walker_arrived', 'walk_started', 'halfway_update'].includes(kind) && shift) return `/app/walks/${shift}/live`
  if (kind === 'waitlist_open') return waitlistLink(data)
  if (kind === 'credit_issued') return '/app/credit'
  if (['receipt', 'payment_failed'].includes(kind) || id(data.order_id)) return '/app/billing'
  if (kind.startsWith('plan_')) return '/app/plans'
  if (shift) return `/app/walks/${shift}`
  if (kind === 'support_reply') return '/app/help/contact'
  return null
}

/** Day groups in Oakwood time, newest first (O-19). */
export function groupByDay(items: NotificationItem[], now = new Date()): { label: string; items: NotificationItem[] }[] {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
  const today = key.format(now)
  const yesterday = key.format(new Date(now.getTime() - 86_400_000))
  const words = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'short', day: 'numeric' })
  const out: { label: string; items: NotificationItem[] }[] = []
  let last = ''
  for (const n of items) {
    const k = key.format(new Date(n.at))
    if (k !== last) {
      out.push({ label: k === today ? 'Today' : k === yesterday ? 'Yesterday' : words.format(new Date(n.at)), items: [] })
      last = k
    }
    out.at(-1)!.items.push(n)
  }
  return out
}

function toItem(r: Record<string, unknown>, role: 'owner' | 'walker'): NotificationItem {
  return {
    id: r.id as string,
    kind: r.kind as string,
    title: r.title as string,
    body: r.body as string,
    href: linkFor(r.kind as string, (r.data as Record<string, unknown>) ?? {}, role),
    read: r.read_at != null,
    at: new Date(r.created_at as Date).toISOString(),
  }
}

const roleOf = (s: Session): 'owner' | 'walker' => (takesWalks(s) ? 'walker' : 'owner')

export async function listNotifications(s: Session, opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<NotificationItem[]> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 200)
  return withUser(s.userId, async (c) =>
    (
      await c.query(
        `select id, kind, title, body, data, read_at, created_at from public.notifications
          where user_id = $1 and ($2::boolean is not true or read_at is null) order by created_at desc, id desc limit $3`,
        [s.userId, opts.unreadOnly ?? false, limit],
      )
    ).rows.map((r) => toItem(r, roleOf(s))),
  )
}

/** G-15: the unread count and the five latest. */
export async function bellData(s: Session): Promise<{ unread: number; latest: NotificationItem[] }> {
  return withUser(s.userId, async (c) => {
    const unread = Number((await c.query(`select count(*)::int n from public.notifications where user_id = $1 and read_at is null`, [s.userId])).rows[0].n)
    const latest = (await c.query(`select id, kind, title, body, data, read_at, created_at from public.notifications where user_id = $1 order by created_at desc, id desc limit 5`, [s.userId])).rows
    return { unread, latest: latest.map((r) => toItem(r, roleOf(s))) }
  })
}

export async function markRead(s: Session, ids: unknown): Promise<Result<number>> {
  const p = z.array(z.string().uuid()).min(1).max(200).safeParse(ids)
  if (!p.success) return err(ErrorCode.INVALID_INPUT, 'Nothing to mark.')
  const n = await withUser(s.userId, async (c) => (await c.query(`update public.notifications set read_at = now() where id = any($1::uuid[]) and user_id = $2 and read_at is null`, [p.data, s.userId])).rowCount ?? 0)
  return ok(n)
}

export async function markAllRead(s: Session): Promise<Result<number>> {
  const n = await withUser(s.userId, async (c) => (await c.query(`update public.notifications set read_at = now() where user_id = $1 and read_at is null`, [s.userId])).rowCount ?? 0)
  return ok(n)
}

// ---------- O-15 preferences ----------

/** Kinds an owner may mute, in the order the settings page lists them. Urgent walk-day kinds are left out. */
export const OWNER_MUTABLE: { kind: string; label: string }[] = [
  { kind: 'walker_confirmed', label: 'Walk confirmed' },
  { kind: 'walker_arrived', label: 'Arrived at your home' },
  { kind: 'walk_started', label: 'Walk started' },
  { kind: 'halfway_update', label: 'Halfway photo' },
  { kind: 'walk_complete', label: 'Walk done' },
  { kind: 'rate_walker', label: 'Rating reminders' },
  { kind: 'chat_message', label: 'New messages' },
  { kind: 'credit_issued', label: 'Credit added' },
  { kind: 'receipt', label: 'Receipts' },
  { kind: 'waitlist_open', label: 'Waitlist times opening' },
].filter((k) => !URGENT_KINDS.has(k.kind))

export type NotificationPrefs = { push: boolean; sms: boolean; email: boolean; muted: string[]; quietStart: string | null; quietEnd: string | null }

export async function loadPrefs(s: Session): Promise<NotificationPrefs> {
  return withUser(s.userId, async (c) => {
    const r = (await c.query(`select push_enabled, sms_enabled, email_enabled, muted_kinds, to_char(quiet_start, 'HH24:MI') qs, to_char(quiet_end, 'HH24:MI') qe from public.notification_settings where user_id = $1`, [s.userId])).rows[0]
    return r
      ? { push: r.push_enabled, sms: r.sms_enabled, email: r.email_enabled, muted: r.muted_kinds ?? [], quietStart: r.qs, quietEnd: r.qe }
      : { push: true, sms: true, email: true, muted: [], quietStart: null, quietEnd: null }
  })
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 21:00.')
export const prefsInput = z
  .object({
    push: z.boolean(),
    sms: z.boolean(),
    email: z.boolean(),
    muted: z.array(z.string()).max(40).transform((a) => [...new Set(a)].filter((k) => OWNER_MUTABLE.some((m) => m.kind === k))),
    quietStart: time.nullable().optional().transform((v) => v ?? null),
    quietEnd: time.nullable().optional().transform((v) => v ?? null),
  })
  .refine((v) => (v.quietStart == null) === (v.quietEnd == null), { message: 'Set both a start and an end for quiet hours, or neither.', path: ['quietEnd'] })

export async function savePrefs(s: Session, raw: unknown): Promise<Result<NotificationPrefs>> {
  const p = prefsInput.safeParse(raw)
  if (!p.success) return err(ErrorCode.INVALID_INPUT, p.error.issues[0]?.message ?? 'Check your choices.')
  const v = p.data
  await withUser(s.userId, (c) =>
    c.query(
      `insert into public.notification_settings (user_id, push_enabled, sms_enabled, email_enabled, muted_kinds, quiet_start, quiet_end)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (user_id) do update set push_enabled = excluded.push_enabled, sms_enabled = excluded.sms_enabled, email_enabled = excluded.email_enabled,
         muted_kinds = excluded.muted_kinds, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end`,
      [s.userId, v.push, v.sms, v.email, v.muted, v.quietStart, v.quietEnd],
    ),
  )
  return ok({ push: v.push, sms: v.sms, email: v.email, muted: v.muted, quietStart: v.quietStart, quietEnd: v.quietEnd })
}
