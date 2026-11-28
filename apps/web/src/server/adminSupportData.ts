import 'server-only'
import { withUser } from '@/lib/db'
import { ticketRef } from './adminSupportTopics'

/** D-10 reads for the support inbox, as the admin under row-level security. */

export type InboxFilters = { status?: string; topic?: string; assigned?: string; q?: string }
export type InboxRow = {
  id: string
  ref: string
  subject: string
  topic: string
  status: string
  from: string
  email: string
  role: string | null
  assignedTo: string | null
  createdAt: string
  lastMessageAt: string
  lastSender: string
  firstReplyAt: string | null
}
export type AdminOption = { id: string; name: string }

const name = (first?: string | null, last?: string | null, email?: string | null) => [first, last].filter(Boolean).join(' ') || email || 'Unknown'

export async function listTickets(adminId: string, f: InboxFilters): Promise<{ rows: InboxRow[]; admins: AdminOption[] }> {
  return withUser(adminId, async (c) => {
    const status = ['open', 'waiting', 'resolved'].includes(f.status ?? '') ? f.status! : f.status === 'all' ? null : 'active'
    const rows = (
      await c.query(
        `select t.id, t.subject, t.topic, t.status::text, t.name, t.email, t.role, t.created_at, t.last_message_at, t.last_sender, t.first_reply_at,
           a.first_name as a_first, a.last_name as a_last, a.email as a_email
         from public.support_tickets t left join public.profiles a on a.id = t.assigned_to
         where ($1::text is null or ($1 = 'active' and t.status <> 'resolved') or t.status::text = $1)
           and ($2::text is null or t.topic = $2)
           and ($3::text is null or ($3 = 'none' and t.assigned_to is null) or t.assigned_to::text = $3)
           and ($4::text is null or concat_ws(' ', t.subject, t.name, t.email) ilike '%' || $4 || '%')
         order by (t.status = 'resolved'), case when t.last_sender = 'user' then 0 else 1 end, t.last_message_at
         limit 300`,
        [status, f.topic || null, f.assigned || null, f.q?.trim().slice(0, 100) || null],
      )
    ).rows
    const admins = (await c.query(`select id, first_name, last_name, email from public.profiles where role = 'admin' and status = 'active' order by first_name, email`)).rows
    return {
      rows: rows.map((r) => ({
        id: r.id,
        ref: ticketRef(r.id),
        subject: r.subject,
        topic: r.topic,
        status: r.status,
        from: r.name || r.email,
        email: r.email,
        role: r.role,
        assignedTo: r.a_email ? name(r.a_first, r.a_last, r.a_email) : null,
        createdAt: new Date(r.created_at).toISOString(),
        lastMessageAt: new Date(r.last_message_at).toISOString(),
        lastSender: r.last_sender,
        firstReplyAt: r.first_reply_at ? new Date(r.first_reply_at).toISOString() : null,
      })),
      admins: admins.map((a) => ({ id: a.id, name: name(a.first_name, a.last_name, a.email) })),
    }
  })
}

export type AdminThread = {
  ticket: InboxRow & { assignedId: string | null; userId: string | null; shiftId: string | null }
  messages: { id: string; sender: 'user' | 'admin' | 'internal_note'; body: string; photos: string[]; author: string | null; emailedAt: string | null; createdAt: string }[]
  context: {
    householdId: string | null
    ownerName: string | null
    phone: string | null
    shift: { id: string; start: string; service: string; state: string; walker: string | null } | null
    recentOrders: { id: string; status: string; amountCents: number; createdAt: string }[]
  }
  admins: AdminOption[]
}

export async function loadTicket(adminId: string, ticketId: string): Promise<AdminThread | null> {
  if (!/^[0-9a-f-]{36}$/i.test(ticketId)) return null
  return withUser(adminId, async (c) => {
    const admins = (await c.query(`select id, first_name, last_name, email from public.profiles where role = 'admin' and status = 'active' order by first_name, email`)).rows.map(
      (a): AdminOption => ({ id: a.id, name: name(a.first_name, a.last_name, a.email) }),
    )
    const t = (
      await c.query(
        `select t.*, t.status::text as status, a.first_name as a_first, a.last_name as a_last, a.email as a_email
         from public.support_tickets t left join public.profiles a on a.id = t.assigned_to where t.id = $1`,
        [ticketId],
      )
    ).rows[0]
    if (!t) return null
    const messages = (
      await c.query(
        `select m.id, m.sender, m.body, m.photo_paths, m.emailed_at, m.created_at, p.first_name, p.last_name, p.email
         from public.support_messages m left join public.profiles p on p.id = m.sender_id where m.ticket_id = $1 order by m.created_at, m.id`,
        [ticketId],
      )
    ).rows
    const hh = t.user_id
      ? (await c.query(`select h.id, p.first_name, p.last_name, p.phone from public.profiles p left join public.households h on h.owner_id = p.id where p.id = $1`, [t.user_id])).rows[0]
      : null
    const shift = t.shift_id
      ? (
          await c.query(
            `select sh.id, sh.scheduled_start, s.name as service, sh.state::text, w.first_name as walker
             from public.shifts sh join public.services s on s.id = sh.service_id left join public.profiles w on w.id = sh.walker_id where sh.id = $1`,
            [t.shift_id],
          )
        ).rows[0]
      : null
    const orders = hh?.id
      ? (await c.query(`select id, status::text, amount_cents, created_at from public.orders where household_id = $1 order by created_at desc limit 5`, [hh.id])).rows
      : []
    return {
      ticket: {
        id: t.id,
        ref: ticketRef(t.id),
        subject: t.subject,
        topic: t.topic,
        status: t.status,
        from: t.name || t.email,
        email: t.email,
        role: t.role,
        assignedTo: t.a_email ? name(t.a_first, t.a_last, t.a_email) : null,
        assignedId: t.assigned_to,
        userId: t.user_id,
        shiftId: t.shift_id,
        createdAt: new Date(t.created_at).toISOString(),
        lastMessageAt: new Date(t.last_message_at).toISOString(),
        lastSender: t.last_sender,
        firstReplyAt: t.first_reply_at ? new Date(t.first_reply_at).toISOString() : null,
      },
      messages: messages.map((m) => ({
        id: m.id,
        sender: m.sender,
        body: m.body,
        photos: m.photo_paths,
        author: m.sender === 'user' ? t.name || t.email : name(m.first_name, m.last_name, m.email),
        emailedAt: m.emailed_at ? new Date(m.emailed_at).toISOString() : null,
        createdAt: new Date(m.created_at).toISOString(),
      })),
      context: {
        householdId: hh?.id ?? null,
        ownerName: hh ? name(hh.first_name, hh.last_name, null) : null,
        phone: hh?.phone ?? null,
        shift: shift ? { id: shift.id, start: new Date(shift.scheduled_start).toISOString(), service: shift.service, state: shift.state, walker: shift.walker } : null,
        recentOrders: orders.map((o) => ({ id: o.id, status: o.status, amountCents: o.amount_cents, createdAt: new Date(o.created_at).toISOString() })),
      },
      admins,
    }
  })
}
