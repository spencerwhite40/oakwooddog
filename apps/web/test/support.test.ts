import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.1.5' }),
}))
class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { db, withUser } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { clearDevOutbox, devOutbox } = await import('@/lib/mail')
const { createTicket, listMyTickets, loadMyTicket, replyAsSender } = await import('@/server/support')
const { replyToTicket, addInternalNote, assignTicket, setTicketStatus } = await import('@/server/adminSupport')
const { listTickets, loadTicket } = await import('@/server/adminSupportData')
const { ticketRef } = await import('@/server/adminSupportTopics')
const { seedAdmin } = await import('@opc/db')

const as = (uid: string | null) => {
  jar.clear()
  if (uid) jar.set(DEV_COOKIE, signDev(uid))
}
const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}
const owner = async (email: string, first: string) => {
  const id = (await db().query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { first_name: first }])).rows[0].id as string
  const hh = (await db().query(`select id from public.households where owner_id = $1`, [id])).rows[0].id as string
  return [id, hh] as const
}
const shiftFor = async (hh: string) => {
  const dog = (await db().query(`insert into public.dogs (household_id, name, weight_lb) values ($1, 'Pepper', 30) returning id`, [hh])).rows[0].id
  return (
    await db().query(
      `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents)
       values ($1, (select id from public.services order by id limit 1), 'one_off', now() - interval '1 day', 30, 40, array[$2::uuid], 1, 'medium', 2800) returning id`,
      [hh, dog],
    )
  ).rows[0].id as string
}

let adminId: string
let ownerId: string
let ownerHh: string
let otherId: string
let otherHh: string
let ticketId: string

beforeAll(async () => {
  ;[ownerId, ownerHh] = await owner('support-owner@example.test', 'Taylor')
  ;[otherId, otherHh] = await owner('support-other@example.test', 'Morgan')
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'support-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
})
beforeEach(() => clearDevOutbox())

describe('support tickets (WP-2.13)', () => {
  it('a submission creates a ticket and emails admin', async () => {
    const shiftId = await shiftFor(ownerHh)
    const photo = new File([new Uint8Array([1, 2, 3])], 'gate latch.jpg', { type: 'image/jpeg' })
    const r = await createTicket({ userId: ownerId, name: 'Taylor', email: 'support-owner@example.test', topic: 'walker', message: 'The gate was left open after the walk.', shiftId, photos: [photo] })
    expect(r.ok).toBe(true)
    ticketId = r.ok ? r.ticketId : ''
    const t = (await db().query(`select user_id, topic, status::text, shift_id, subject, last_sender from public.support_tickets where id = $1`, [ticketId])).rows[0]
    expect(t).toMatchObject({ user_id: ownerId, topic: 'walker', status: 'open', shift_id: shiftId, last_sender: 'user' })
    expect(t.subject).toMatch(/^My walker: The gate was left open/)
    const m = (await db().query(`select sender, body, photo_paths from public.support_messages where ticket_id = $1`, [ticketId])).rows
    expect(m).toEqual([{ sender: 'user', body: 'The gate was left open after the walk.', photo_paths: [expect.stringMatching(new RegExp(`^${ticketId}/.*gate_latch\\.jpg$`))] }])
    expect(devOutbox()).toHaveLength(1)
    expect(devOutbox()[0]!).toMatchObject({ to: 'admin@example.test', replyTo: 'support-owner@example.test', tag: 'support_new' })
    expect(devOutbox()[0]!.subject).toContain(ticketRef(ticketId))
  })

  it('validates the form, photos and the walk', async () => {
    expect(await createTicket({ userId: ownerId, email: 'nope', topic: 'other', message: '' })).toMatchObject({ ok: false, fields: { email: expect.any(String), message: 'Write a message' } })
    expect(await createTicket({ userId: ownerId, email: 'support-owner@example.test', topic: 'nonsense', message: 'Hi' })).toMatchObject({ ok: false, fields: { topic: 'Pick a topic' } })
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' })
    expect(await createTicket({ userId: ownerId, email: 'support-owner@example.test', topic: 'other', message: 'Hi', photos: [pdf] })).toMatchObject({ ok: false, fields: { photos: expect.any(String) } })
    // Someone else's walk cannot be attached.
    const theirs = await shiftFor(otherHh)
    expect(await createTicket({ userId: ownerId, email: 'support-owner@example.test', topic: 'walker', message: 'Hi', shiftId: theirs })).toMatchObject({ ok: false, fields: { shiftId: expect.any(String) } })
    expect(devOutbox()).toHaveLength(0)
  })

  it('the public form opens a ticket with no account', async () => {
    const r = await createTicket({ userId: null, name: 'Visitor', email: 'visitor@example.test', topic: 'booking', subject: 'Do you walk on Sundays?', message: 'Thinking of signing up.' })
    expect(r.ok).toBe(true)
    expect(devOutbox()[0]!.subject).toContain('Do you walk on Sundays?')
  })

  it('row-level security keeps one owner from another owner’s ticket', async () => {
    expect((await listMyTickets(otherId)).map((t) => t.id)).not.toContain(ticketId)
    expect(await loadMyTicket(otherId, ticketId)).toBeNull()
    // Reading the tables directly as the other owner returns nothing either.
    const direct = await withUser(otherId, async (c) => [
      (await c.query(`select id from public.support_tickets where id = $1`, [ticketId])).rowCount,
      (await c.query(`select id from public.support_messages where ticket_id = $1`, [ticketId])).rowCount,
    ])
    expect(direct).toEqual([0, 0])
    expect(await replyAsSender(otherId, ticketId, 'Let me in')).toMatchObject({ ok: false })
    expect((await listMyTickets(ownerId)).map((t) => t.id)).toEqual([ticketId])
  })

  it('an admin reply is appended and emailed to the sender', async () => {
    as(ownerId)
    expect(await redirectOf(replyToTicket(ticketId, 'hello'))).toBe('/app')
    as(adminId)
    expect(await replyToTicket(ticketId, 'So sorry. I have talked with the walker.\nIt will not happen again.')).toEqual({ ok: true })
    expect(devOutbox()).toHaveLength(1)
    const mail = devOutbox()[0]!
    expect(mail).toMatchObject({ to: 'support-owner@example.test', tag: 'support_reply' })
    expect(mail.subject).toContain(ticketRef(ticketId))
    expect(mail.text).toContain('> So sorry. I have talked with the walker.')
    expect(mail.html).toMatch(/<html/i)
    const t = (await db().query(`select status::text, first_reply_at, last_sender from public.support_tickets where id = $1`, [ticketId])).rows[0]
    expect(t).toMatchObject({ status: 'waiting', last_sender: 'admin' })
    expect(t.first_reply_at).not.toBeNull()
    const thread = await loadMyTicket(ownerId, ticketId)
    expect(thread?.messages.map((m) => [m.sender, m.authorName])).toEqual([
      ['user', null],
      ['admin', 'Oakwood Pet Care'],
    ])
    expect((await db().query(`select emailed_at from public.support_messages where ticket_id = $1 and sender = 'admin'`, [ticketId])).rows[0].emailed_at).not.toBeNull()
  })

  it('the sender can answer in the thread, which reopens it and tells admin', async () => {
    expect(await replyAsSender(ownerId, ticketId, 'Thank you!')).toEqual({ ok: true, ticketId })
    expect((await db().query(`select status::text from public.support_tickets where id = $1`, [ticketId])).rows[0].status).toBe('open')
    expect(devOutbox()[0]!).toMatchObject({ to: 'admin@example.test', subject: expect.stringContaining(`Reply on ${ticketRef(ticketId)}`) })
    expect((await loadMyTicket(ownerId, ticketId))?.messages.at(-1)).toMatchObject({ sender: 'user', body: 'Thank you!' })
  })

  it('internal notes never reach the owner', async () => {
    as(adminId)
    expect(await addInternalNote(ticketId, 'Walker on second warning.')).toEqual({ ok: true })
    expect(devOutbox()).toHaveLength(0)
    const mine = await loadMyTicket(ownerId, ticketId)
    expect(mine?.messages.some((m) => m.body.includes('second warning'))).toBe(false)
    const direct = await withUser(ownerId, (c) => c.query(`select body from public.support_messages where ticket_id = $1`, [ticketId]))
    expect(direct.rows.map((r) => r.body)).not.toContain('Walker on second warning.')
    // Admins see the note in the thread.
    const admin = await loadTicket(adminId, ticketId)
    expect(admin?.messages.map((m) => m.sender)).toEqual(['user', 'admin', 'user', 'internal_note'])
    // A later reply email carries only the reply, never the note.
    expect(await replyToTicket(ticketId, 'Glad to help.')).toEqual({ ok: true })
    expect(devOutbox()[0]!.text).not.toContain('second warning')
    expect(devOutbox()[0]!.html).not.toContain('second warning')
  })

  it('admins filter, assign and close tickets, and each change is audited', async () => {
    as(adminId)
    const inbox = await listTickets(adminId, {})
    expect(inbox.rows.map((r) => r.id)).toContain(ticketId)
    expect((await listTickets(adminId, { topic: 'billing' })).rows).toEqual([])
    expect((await listTickets(adminId, { q: 'gate' })).rows.map((r) => r.id)).toEqual([ticketId])
    expect(inbox.admins.map((a) => a.id)).toContain(adminId)
    expect(await assignTicket(ticketId, adminId)).toEqual({ ok: true })
    expect((await listTickets(adminId, { assigned: adminId })).rows.map((r) => r.id)).toEqual([ticketId])
    expect(await setTicketStatus(ticketId, 'resolved')).toEqual({ ok: true })
    expect((await listTickets(adminId, {})).rows.map((r) => r.id)).not.toContain(ticketId)
    expect((await listTickets(adminId, { status: 'resolved' })).rows.map((r) => r.id)).toContain(ticketId)
    const audit = (await db().query(`select action from public.audit_log where entity = 'support_ticket' and entity_id = $1 order by id`, [ticketId])).rows.map((r) => r.action)
    expect(audit).toEqual(expect.arrayContaining(['support_reply', 'support_note', 'support_assign', 'support_status']))
    // Owners cannot use admin tools.
    as(ownerId)
    expect(await redirectOf(setTicketStatus(ticketId, 'open'))).toBe('/app')
    expect(await redirectOf(addInternalNote(ticketId, 'x'))).toBe('/app')
    // Through row-level security an owner sees only their own ticket, never another sender's.
    expect((await listTickets(ownerId, { status: 'all' })).rows.map((r) => r.id)).toEqual([ticketId])
  })
})
