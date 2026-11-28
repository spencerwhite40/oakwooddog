import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUser, ownerWithDog, openShift, sql } from '../../../packages/db/test/helpers'

// D-17 team and roles (invites through the mail adapter, P-25 removal, self and last-owner guards),
// D-16 audit log (filters, read only, admins only, CSV) and the D-14 closed-day actions.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.8.0.1' }),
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

const { withUser, rpc } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { clearDevOutbox, devOutbox } = await import('@/lib/mail')
const T = await import('@/server/adminTeam')
const { loadTeam } = await import('@/server/adminTeamData')
const { acceptInviteAction } = await import('@/server/inviteActions')
const { loadInvite } = await import('@/server/acceptInvite')
const { auditCsv, parseAuditFilters, searchAudit } = await import('@/server/adminAuditData')
const { removeBlackout, saveBlackout } = await import('@/server/adminCalendar')
const { ADMIN_NAV } = await import('@/components/admin/nav')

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
const tokenIn = (text: string) => /\/invite\/([A-Za-z0-9_-]+)/.exec(text)![1]!

let boss: string
let ownerId: string

beforeAll(async () => {
  boss = await createUser('admin', 'Bo')
  ownerId = await createUser('owner', 'Olga')
})
beforeEach(() => clearDevOutbox())

describe('team and roles (D-17)', () => {
  it('admins made before roles existed are business owners', async () => {
    expect((await sql(`select admin_role::text from public.profiles where id = $1`, [boss])).rows[0].admin_role).toBe('owner')
    expect((await sql(`select admin_role from public.profiles where id = $1`, [ownerId])).rows[0].admin_role).toBeNull()
  })

  it('an invite creates a pending row and sends the link; accepting it makes an admin with that role', async () => {
    as(boss)
    const r = await T.inviteAdmin({ email: 'New.Ops@Example.test', role: 'operations' })
    expect(r.ok).toBe(true)
    const pending = (await loadTeam(boss)).invites
    expect(pending).toMatchObject([{ email: 'new.ops@example.test', role: 'operations', expired: false }])
    expect(devOutbox()).toHaveLength(1)
    expect(devOutbox()[0]).toMatchObject({ to: 'new.ops@example.test', tag: 'admin_invite' })
    const token = tokenIn(devOutbox()[0]!.text)
    expect(await sql(`select 1 from public.audit_log where action = 'invite_admin' and actor_id = $1`, [boss])).toHaveProperty('rowCount', 1)

    as(null)
    expect(await redirectOf(acceptInviteAction({}, fd({ token, firstName: 'Opal', lastName: 'Ops', password: '' })))).toBe('/admin')
    const p = (await sql(`select id, role::text, admin_role::text, first_name from public.profiles where lower(email) = 'new.ops@example.test'`)).rows[0]
    expect(p).toMatchObject({ role: 'admin', admin_role: 'operations', first_name: 'Opal' })
    expect((await sql(`select 1 from public.households where owner_id = $1`, [p.id])).rowCount).toBe(0)
    expect((await loadTeam(boss)).invites).toHaveLength(0)
    expect((await loadTeam(boss)).members.map((m) => m.email)).toContain('new.ops@example.test')
  })

  it('a revoked invite link no longer works', async () => {
    as(boss)
    const r = await T.inviteAdmin({ email: 'revoked@example.test', role: 'support' })
    const token = tokenIn(devOutbox()[0]!.text)
    expect(await T.revokeInvite({ inviteId: r.ok ? r.data!.inviteId : '' })).toEqual({ ok: true })
    expect(await loadInvite(token)).toEqual({ state: 'invalid' })
  })

  it('refuses an invite to someone already on the team', async () => {
    as(boss)
    const email = (await sql(`select email from public.profiles where id = $1`, [boss])).rows[0].email
    expect(await T.inviteAdmin({ email, role: 'support' })).toMatchObject({ ok: false, fields: { email: expect.any(String) } })
  })

  it('only a business owner changes the team', async () => {
    const helper = await createUser('admin', 'Sue')
    await sql(`update public.profiles set admin_role = 'support' where id = $1`, [helper])
    as(helper)
    expect(await T.inviteAdmin({ email: 'sneaky@example.test', role: 'owner' })).toMatchObject({ ok: false })
    expect(await T.setAdminRole({ userId: helper, role: 'owner' })).toMatchObject({ ok: false })
    expect(await T.removeAdmin({ userId: boss, reason: 'coup attempt', confirm: 'REMOVE' })).toMatchObject({ ok: false })
    // Nor by writing the column directly.
    await expect(withUser(helper, (c) => c.query(`update public.profiles set admin_role = 'owner' where id = $1`, [helper]))).rejects.toThrow()
    expect((await sql(`select admin_role::text from public.profiles where id = $1`, [helper])).rows[0].admin_role).toBe('support')
    // Owners and walkers cannot reach the actions at all.
    as(ownerId)
    expect(await redirectOf(T.inviteAdmin({ email: 'x@example.test', role: 'support' }))).toBe('/app')
  })

  it('P-25 removal: needs REMOVE and a reason, never yourself; removes and audits', async () => {
    const leaving = await createUser('admin', 'Lee')
    as(boss)
    expect(await T.removeAdmin({ userId: boss, reason: 'testing', confirm: 'REMOVE' })).toMatchObject({ ok: false, message: 'You cannot remove yourself.' })
    expect(await withUser(boss, (c) => rpc(c, 'admin_remove_admin', [boss, 'testing', 'REMOVE']))).toMatchObject({ ok: false, code: 'CANNOT_REMOVE_SELF' })
    expect(await T.removeAdmin({ userId: leaving, reason: 'moving away', confirm: 'remove' })).toMatchObject({ ok: false, fields: { confirm: expect.any(String) } })
    expect(await T.removeAdmin({ userId: leaving, reason: '', confirm: 'REMOVE' })).toMatchObject({ ok: false, fields: { reason: expect.any(String) } })
    expect(await T.removeAdmin({ userId: leaving, reason: 'moving away', confirm: 'REMOVE' })).toEqual({ ok: true })
    expect((await sql(`select status::text, deactivation_reason from public.profiles where id = $1`, [leaving])).rows[0]).toEqual({ status: 'deactivated', deactivation_reason: 'admin_removed' })
    expect((await sql(`select actor_id, reason from public.audit_log where action = 'remove_admin' and entity_id = $1`, [leaving])).rows).toEqual([{ actor_id: boss, reason: 'moving away' }])
    as(leaving)
    expect(await redirectOf(T.inviteAdmin({ email: 'y@example.test', role: 'support' }))).not.toBeNull()
  })

  it('keeps at least one business owner', async () => {
    const owners = (await sql(`select id from public.profiles where role = 'admin' and admin_role = 'owner' and status = 'active'`)).rows.map((r) => r.id as string)
    // Demote every other owner, then try to demote the last one.
    for (const id of owners.filter((x) => x !== boss)) await sql(`update public.profiles set admin_role = 'operations' where id = $1`, [id])
    as(boss)
    expect(await T.setAdminRole({ userId: boss, role: 'operations' })).toMatchObject({ ok: false })
    expect(await withUser(boss, (c) => rpc(c, 'admin_set_admin_role', [boss, 'operations', null]))).toMatchObject({ ok: false, code: 'LAST_OWNER' })
    const other = await createUser('admin', 'Max')
    expect(await T.setAdminRole({ userId: other, role: 'support' })).toEqual({ ok: true })
    expect((await sql(`select admin_role::text from public.profiles where id = $1`, [other])).rows[0].admin_role).toBe('support')
  })
})

describe('audit log (D-16)', () => {
  it('filters by action, record and who; "system" means no actor', async () => {
    await sql(`insert into public.audit_log (actor_id, action, entity, entity_id, reason) values (null, 'nightly_job', 'shift', 'job-1', 'cron')`)
    const byAction = await searchAudit(boss, parseAuditFilters({ action: 'nightly_job' }))
    expect(byAction).toMatchObject([{ actorName: 'System', entity: 'shift', entityId: 'job-1' }])
    expect((await searchAudit(boss, parseAuditFilters({ actor: 'system', action: 'nightly_job' }))).length).toBe(1)
    const mine = await searchAudit(boss, parseAuditFilters({ actor: 'Bo' }))
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.every((r) => r.actorId === boss)).toBe(true)
    expect(await searchAudit(boss, parseAuditFilters({ to: '2001-01-01' }))).toHaveLength(0)
    expect(parseAuditFilters({ action: "x' or 1=1", from: 'soon' })).toMatchObject({ action: '', from: '' })
  })

  it('is append-only and admins only', async () => {
    const id = (await sql(`select id from public.audit_log order by id desc limit 1`)).rows[0].id
    await expect(sql(`update public.audit_log set reason = 'edited' where id = $1`, [id])).rejects.toThrow()
    await expect(sql(`delete from public.audit_log where id = $1`, [id])).rejects.toThrow()
    expect(await withUser(ownerId, async (c) => (await c.query(`select * from public.audit_log`)).rowCount)).toBe(0)
  })

  it('exports CSV with formulas neutralised', () => {
    const csv = auditCsv([{ id: '1', actorId: null, actorName: 'System', action: 'x', entity: 'y', entityId: null, before: null, after: { a: 1 }, reason: '=HYPERLINK("http://bad")', createdAt: '2026-01-01T00:00:00.000Z' }])
    const [head, row] = csv.trim().split('\r\n')
    expect(head).toBe('time,actor,actor_id,action,entity,target,before,after,reason')
    expect(row).toContain(`"'=HYPERLINK(""http://bad"")"`)
    expect(row).toContain(`"{""a"":1}"`)
  })
})

describe('closed days, admin side (D-14)', () => {
  it('saves and removes with a reason, audits both, and counts walks already booked', async () => {
    const home = await ownerWithDog('CalendarOwner')
    const start = new Date(Date.now() + 10 * 86400_000)
    const day = start.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    await openShift(home.hh, home.dog, 240)
    as(ownerId)
    expect(await redirectOf(saveBlackout({ date: day, reason: 'Closed' }))).toBe('/app')
    as(boss)
    expect(await saveBlackout({ date: day, reason: '' })).toMatchObject({ ok: false, fields: { reason: expect.any(String) } })
    const r = await saveBlackout({ date: day, reason: 'Team retreat' })
    expect(r).toMatchObject({ ok: true })
    expect(r.ok && r.data!.bookedWalks).toBeGreaterThanOrEqual(1)
    expect((await sql(`select reason, created_by from public.blackout_dates where date = $1`, [day])).rows).toEqual([{ reason: 'Team retreat', created_by: boss }])
    expect(await removeBlackout(day)).toEqual({ ok: true })
    expect(await removeBlackout(day)).toMatchObject({ ok: false })
    const logged = (await sql(`select action from public.audit_log where entity = 'blackout_date' and entity_id = $1 order by id`, [day])).rows.map((x) => x.action)
    expect(logged).toEqual(['blackout_save', 'blackout_remove'])
  })
})

describe('admin nav', () => {
  it('lists the new pages', () => {
    const hrefs = ADMIN_NAV.flatMap((g) => g.items.map((i) => i.href))
    for (const h of ['/admin/walkers', '/admin/orders', '/admin/calendar', '/admin/audit', '/admin/team', '/admin/content']) expect(hrefs).toContain(h)
  })
})
