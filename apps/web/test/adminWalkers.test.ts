import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { approvedWalker, createUser, ownerWithDog, openShift, rpc, sql } from '../../../packages/db/test/helpers'

// D-06 walkers: application decisions (interview, approve with or without an account, decline with a
// message), P-25 suspension with the typed word, background checks, strikes and appeals, admin notes, and the
// A-13 invite that turns an approved applicant into a walker account.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.6.0.1' }),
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

const { withUser } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { clearDevOutbox, devOutbox } = await import('@/lib/mail')
const { getConfig } = await import('@/lib/config')
const W = await import('@/server/adminWalkers')
const { listApplications, listWalkers, loadWalker } = await import('@/server/adminWalkersData')
const { loadInvite } = await import('@/server/acceptInvite')
const { acceptInviteAction } = await import('@/server/inviteActions')
const { submitWalkerInterest } = await import('@/server/publicForms')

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
const fd = (o: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) f.set(k, v)
  return f
}
const application = async (email: string, name = 'Riley Applicant') =>
  (
    await sql(`insert into public.walker_interest (name, email, phone, address, is_oakwood_resident, notes) values ($1, $2, '937-555-0101', '2 Oak Ave', true, 'I love dogs') returning id`, [
      name,
      email,
    ])
  ).rows[0].id as string
const audit = async (action: string, entityId: string) =>
  (await sql(`select actor_id, before, after, reason from public.audit_log where action = $1 and entity_id = $2 order by id`, [action, entityId])).rows

let adminId: string
let ownerId: string
let home: Awaited<ReturnType<typeof ownerWithDog>>

beforeAll(async () => {
  adminId = await createUser('admin', 'Ada')
  home = await ownerWithDog('WalkerPagesOwner')
  ownerId = home.owner
})
beforeEach(() => clearDevOutbox())

describe('applications (D-06)', () => {
  it('a Work with us submission lands on the Applications tab', async () => {
    const r = await submitWalkerInterest(fd({ name: 'Pat Form', email: 'pat.form@example.test', phone: '937-555-0110', address: '10 Far Hills Ave, Oakwood, OH', notes: 'Weekday mornings' }), '10.6.1.1')
    expect(r.status).toBe('done')
    const { open } = await listApplications(adminId)
    expect(open.map((a) => a.email)).toContain('pat.form@example.test')
  })

  it('refuses non-admins in the action and in SQL', async () => {
    const id = await application('nope@example.test')
    as(ownerId)
    expect(await redirectOf(W.decideApplication({ applicationId: id, decision: 'approved', reason: 'good fit' }))).toBe('/app')
    expect(await rpc(ownerId, 'admin_decide_application', [id, 'approved', 'good fit', null, null, 'x'.repeat(64), new Date(Date.now() + 86400_000)])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect((await sql(`select status from public.walker_interest where id = $1`, [id])).rows[0].status).toBe('new')
  })

  it('sets an interview and emails the time', async () => {
    const id = await application('interview@example.test', 'Ivy Interview')
    as(adminId)
    const r = await W.decideApplication({ applicationId: id, decision: 'interview', interviewAt: '2031-03-04T10:30', message: 'Meet at the library' })
    expect(r.ok).toBe(true)
    const row = (await sql(`select status, interview_at from public.walker_interest where id = $1`, [id])).rows[0]
    expect(row.status).toBe('interview')
    expect(new Date(row.interview_at).toISOString()).toBe('2031-03-04T15:30:00.000Z')
    expect(devOutbox()).toHaveLength(1)
    expect(devOutbox()[0]).toMatchObject({ to: 'interview@example.test', tag: 'walker_interview' })
    expect(devOutbox()[0]!.text).toContain('Meet at the library')
    expect(await audit('application_interview', id)).toHaveLength(1)
  })

  it('declining needs a reason and a message, and emails the message', async () => {
    const id = await application('decline@example.test', 'Dee Cline')
    as(adminId)
    const noMsg = await W.decideApplication({ applicationId: id, decision: 'declined', reason: 'outside area' })
    expect(noMsg).toMatchObject({ ok: false, fields: { message: expect.any(String) } })
    const noReason = await W.decideApplication({ applicationId: id, decision: 'declined', reason: '', message: 'We only hire Oakwood residents right now.' })
    expect(noReason).toMatchObject({ ok: false, fields: { reason: expect.any(String) } })
    expect(await W.decideApplication({ applicationId: id, decision: 'declined', reason: 'outside area', message: 'We only hire Oakwood residents right now.' })).toMatchObject({ ok: true })
    expect(devOutbox()).toHaveLength(1)
    expect(devOutbox()[0]).toMatchObject({ to: 'decline@example.test', tag: 'walker_declined' })
    expect(devOutbox()[0]!.text).toContain('We only hire Oakwood residents right now.')
    const [a] = await audit('application_declined', id)
    expect(a).toMatchObject({ actor_id: adminId, reason: 'outside area', before: { status: 'new' } })
    // A decided application cannot be decided again.
    expect(await W.decideApplication({ applicationId: id, decision: 'approved', reason: 'changed my mind' })).toMatchObject({ ok: false })
  })

  it('approving an applicant with no account sends a walker invite; accepting it makes an approved walker', async () => {
    const id = await application('newwalker@example.test', 'Nova Walker')
    as(adminId)
    const r = await W.decideApplication({ applicationId: id, decision: 'approved', reason: 'great interview', message: 'Welcome aboard.' })
    expect(r).toEqual({ ok: true, data: { invited: true, userId: null } })
    const invite = (await sql(`select role, email, accepted_at from public.invites where application_id = $1`, [id])).rows
    expect(invite).toEqual([{ role: 'walker', email: 'newwalker@example.test', accepted_at: null }])
    expect(devOutbox()).toHaveLength(1)
    const mail = devOutbox()[0]!
    expect(mail).toMatchObject({ to: 'newwalker@example.test', tag: 'walker_invite' })
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(mail.text)![1]!
    // The token is stored only as a hash.
    expect((await sql(`select count(*)::int n from public.invites where token_hash = $1`, [token])).rows[0].n).toBe(0)

    as(null)
    expect(await loadInvite(token)).toMatchObject({ state: 'open', email: 'newwalker@example.test', role: 'walker' })
    const home = await redirectOf(acceptInviteAction({}, fd({ token, firstName: 'Nova', lastName: 'Walker', password: '' })))
    expect(home).toBe('/walker')
    const p = (await sql(`select p.id, p.role::text, p.status::text, w.approved_at is not null as approved from public.profiles p join public.walker_profiles w on w.user_id = p.id where lower(p.email) = 'newwalker@example.test'`)).rows[0]
    expect(p).toMatchObject({ role: 'walker', status: 'active', approved: true })
    expect(await loadInvite(token)).toEqual({ state: 'used' })
    // The link works once.
    as(null)
    expect(await acceptInviteAction({}, fd({ token, firstName: 'Nova', lastName: 'Walker', password: '' }))).toMatchObject({ message: expect.any(String) })
  })

  it('approving an applicant who already has a walker account approves that account', async () => {
    const walker = await createUser('walker', 'Sam')
    const email = (await sql(`select email from public.profiles where id = $1`, [walker])).rows[0].email as string
    const id = await application(email, 'Sam Existing')
    expect((await listWalkers(adminId, 'applications')).map((w) => w.id)).toContain(walker)
    as(adminId)
    expect(await W.decideApplication({ applicationId: id, decision: 'approved', reason: 'checked out' })).toEqual({ ok: true, data: { invited: false, userId: walker } })
    const p = (await sql(`select p.status::text, w.approved_at from public.profiles p join public.walker_profiles w on w.user_id = p.id where p.id = $1`, [walker])).rows[0]
    expect(p.status).toBe('active')
    expect(p.approved_at).not.toBeNull()
    expect((await sql(`select kind from public.notification_outbox where user_id = $1 and kind = 'walker_approved'`, [walker])).rowCount).toBe(1)
  })

  it('an expired or unknown invite link is refused', async () => {
    expect(await loadInvite('not-a-real-token-but-long-enough')).toEqual({ state: 'invalid' })
    expect(await loadInvite('../etc')).toEqual({ state: 'invalid' })
  })
})

describe('suspending a walker (P-25)', () => {
  it('needs SUSPEND typed and a reason, releases claimed walks, emails the walker, and audits', async () => {
    const walker = await approvedWalker('Suzy')
    const shift = await openShift(home.hh, home.dog, 72)
    expect((await rpc(walker, 'claim_shift', [shift, 'board'])).ok).toBe(true)
    as(adminId)
    expect(await W.suspendWalker({ walkerId: walker, reason: 'late twice', confirm: 'suspend' })).toMatchObject({ ok: false, fields: { confirm: expect.any(String) } })
    expect(await W.suspendWalker({ walkerId: walker, reason: '', confirm: 'SUSPEND' })).toMatchObject({ ok: false, fields: { reason: expect.any(String) } })
    // The SQL function checks the word itself, too.
    expect(await rpc(adminId, 'admin_suspend_walker', [walker, 'late twice', 'yes'])).toMatchObject({ ok: false, code: 'CONFIRMATION_REQUIRED' })
    expect((await sql(`select status from public.profiles where id = $1`, [walker])).rows[0].status).toBe('active')

    expect(await W.suspendWalker({ walkerId: walker, reason: 'late twice', confirm: 'SUSPEND' })).toEqual({ ok: true, data: { releasedShifts: 1 } })
    expect((await sql(`select status::text, deactivation_reason from public.profiles where id = $1`, [walker])).rows[0]).toEqual({ status: 'deactivated', deactivation_reason: 'admin_suspended' })
    expect((await sql(`select state::text, walker_id from public.shifts where id = $1`, [shift])).rows[0]).toEqual({ state: 'open', walker_id: null })
    expect((await sql(`select 1 from public.notification_outbox where user_id = $1 and kind = 'walker_suspended'`, [walker])).rowCount).toBe(1)
    expect(await audit('suspend_walker', walker)).toMatchObject([{ actor_id: adminId, reason: 'late twice', after: { status: 'deactivated', released_shifts: 1 } }])
    expect((await listWalkers(adminId, 'inactive')).map((w) => w.id)).toContain(walker)
    expect((await rpc(walker, 'claim_shift', [shift, 'board'])).ok).toBe(false)

    // Reactivate brings them back.
    expect(await W.reactivateWalker({ walkerId: walker, reason: 'talked it through' })).toEqual({ ok: true })
    expect((await sql(`select status::text from public.profiles where id = $1`, [walker])).rows[0].status).toBe('active')
  })

  it('refuses non-admins', async () => {
    const walker = await approvedWalker('Norm')
    as(walker)
    expect(await redirectOf(W.suspendWalker({ walkerId: walker, reason: 'self', confirm: 'SUSPEND' }))).toBe('/walker')
    expect(await rpc(ownerId, 'admin_suspend_walker', [walker, 'nope', 'SUSPEND'])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})

describe('walker record (D-06 detail)', () => {
  it('records the background check and shows documents and training on the detail', async () => {
    const walker = await approvedWalker('Bea')
    as(adminId)
    expect(await W.recordBackgroundCheck({ walkerId: walker, date: '', result: 'clear' })).toMatchObject({ ok: false, fields: { date: expect.any(String) } })
    expect(await W.recordBackgroundCheck({ walkerId: walker, date: '2026-11-02', result: 'clear', note: 'Checkr report 123' })).toEqual({ ok: true })
    const d = await loadWalker(adminId, walker, await getConfig())
    expect(d!.documents).toMatchObject({ backgroundCheckDate: '2026-11-02', backgroundCheckResult: 'clear', agreementVersion: 1 })
    expect(d!.training).toMatchObject({ current: true, version: 1 })
    expect((await sql(`select count(*)::int n from public.audit_log where entity_id = $1 and action like '%background%'`, [walker])).rows[0].n).toBe(1)
  })

  it('voids a strike on an upheld appeal, waiving its deduction', async () => {
    const walker = await approvedWalker('Stu')
    const shift = await openShift(home.hh, home.dog, 30)
    const strike = (await sql(`insert into public.strikes (walker_id, shift_id, kind) values ($1, $2, 'late_cancel') returning id`, [walker, shift])).rows[0].id as string
    await sql(`insert into public.deductions (walker_id, shift_id, amount_cents, reason) values ($1, $2, 1000, 'late release')`, [walker, shift])
    const other = await approvedWalker('Other')
    as(adminId)
    expect(await W.voidStrike({ walkerId: other, strikeId: strike, reason: 'wrong walker' })).toMatchObject({ ok: false })
    expect(await W.voidStrike({ walkerId: walker, strikeId: strike, reason: 'owner moved the walk' })).toEqual({ ok: true })
    expect((await sql(`select voided_at is not null as v, void_reason from public.strikes where id = $1`, [strike])).rows[0]).toEqual({ v: true, void_reason: 'owner moved the walk' })
    expect((await sql(`select waived_at is not null as w from public.deductions where shift_id = $1`, [shift])).rows[0].w).toBe(true)
  })

  it('notes are admin only and audited', async () => {
    const walker = await approvedWalker('Nia')
    as(adminId)
    expect(await W.saveWalkerNotes({ walkerId: walker, notes: 'Great with big dogs' })).toEqual({ ok: true })
    expect((await loadWalker(adminId, walker, await getConfig()))!.notes).toBe('Great with big dogs')
    expect(await withUser(walker, async (c) => (await c.query(`select * from public.walker_admin_notes`)).rowCount)).toBe(0)
    expect(await audit('walker_notes', walker)).toMatchObject([{ before: { notes: '' }, after: { notes: 'Great with big dogs' } }])
    expect(await W.saveWalkerNotes({ walkerId: ownerId, notes: 'not a walker' })).toMatchObject({ ok: false })
  })
})
