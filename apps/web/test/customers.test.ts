import { beforeAll, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.1.3' }),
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

const { db } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { setHouseholdMeetGreet, setAccessTestPassed, saveHouseholdNotes } = await import('@/server/adminCustomers')
const { searchCustomers, loadCustomer } = await import('@/server/adminCustomersData')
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
const audits = async (id: string) =>
  (await db().query(`select actor_id, action, before, after from public.audit_log where entity = 'household' and entity_id = $1 order by id`, [id])).rows

let adminId: string
let ownerId: string
let householdId: string
let requestId: string

beforeAll(async () => {
  ownerId = (
    await db().query(`insert into auth.users (email, raw_user_meta_data) values ('casey@example.test', '{"first_name":"Casey","last_name":"Lane","phone":"9375550111"}') returning id`)
  ).rows[0].id
  householdId = (await db().query(`update public.households set address1 = '12 Far Hills Ave', city = 'Oakwood' where owner_id = $1 returning id`, [ownerId])).rows[0].id
  await db().query(`insert into public.dogs (household_id, name, breed, weight_lb) values ($1, 'Biscuit', 'Beagle', 24), ($1, 'Moosewood', 'Lab', 70)`, [householdId])
  await db().query(`insert into public.intake_progress (household_id, step, completed_steps) values ($1, 4, '{1,2,3}')`, [householdId])
  requestId = (
    await db().query(`insert into public.meet_greet_requests (name, email, phone, address, dogs_text) values ('Casey Lane', 'CASEY@example.test', '9375550111', '12 Far Hills Ave', 'Biscuit and Moosewood') returning id`)
  ).rows[0].id
  await db().query(`insert into auth.users (email, raw_user_meta_data) values ('other-owner@example.test', '{"first_name":"Robin"}')`)
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'cust-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
})

describe('admin customers (WP-2.10, D-05)', () => {
  it('lists and searches households by owner, address or dog', async () => {
    const all = await searchCustomers(adminId, '')
    expect(all.map((r) => r.ownerName)).toEqual(expect.arrayContaining(['Casey Lane', 'Robin']))
    expect(all.some((r) => r.ownerName === 'Admin')).toBe(false)
    expect((await searchCustomers(adminId, 'moosewood')).map((r) => r.householdId)).toEqual([householdId])
    expect((await searchCustomers(adminId, '12 far hills')).map((r) => r.householdId)).toEqual([householdId])
    expect((await searchCustomers(adminId, '5550111'))[0]).toMatchObject({ householdId, dogNames: ['Biscuit', 'Moosewood'], intakeDone: false })
    // An owner reading through the same function sees only themselves (row-level security).
    expect((await searchCustomers(ownerId, '')).map((r) => r.householdId)).toEqual([householdId])
  })

  it('loads the household detail with dogs, intake, plan, orders, shifts and notes', async () => {
    const d = await loadCustomer(adminId, householdId)
    expect(d?.household).toMatchObject({ ownerName: 'Casey Lane', meetGreetStatus: 'none', accessTestPassed: false })
    expect(d?.dogs.map((x) => [x.name, x.sizeClass])).toEqual([
      ['Biscuit', 'medium'],
      ['Moosewood', 'large'],
    ])
    expect(d?.intake).toMatchObject({ step: 4, completedSteps: [1, 2, 3], completedAt: null })
    expect(d?.plans).toEqual([])
    expect(d?.orders).toEqual([])
    expect(d?.shifts).toEqual([])
    expect(d?.meetGreetRequests.map((r) => r.id)).toEqual([requestId])
    expect(await loadCustomer(adminId, 'not-a-uuid')).toBeNull()
  })

  it('refuses non-admins for every button', async () => {
    as(ownerId)
    expect(await redirectOf(setHouseholdMeetGreet(householdId, 'done'))).toBe('/app')
    expect(await redirectOf(setAccessTestPassed(householdId, true))).toBe('/app')
    expect(await redirectOf(saveHouseholdNotes(householdId, 'hi'))).toBe('/app')
    expect(await audits(householdId)).toEqual([])
  })

  it('schedules the meet and greet: household flag, the matching request, the owner email, all audited', async () => {
    as(adminId)
    expect(await setHouseholdMeetGreet(householdId, 'scheduled')).toMatchObject({ ok: false, fields: { at: 'Pick the date and time' } })
    expect(await setHouseholdMeetGreet(householdId, 'scheduled', '2026-12-05T10:00', 'Saturday')).toEqual({ ok: true })
    const h = (await db().query(`select meet_greet_status, meet_greet_at from public.households where id = $1`, [householdId])).rows[0]
    expect(h.meet_greet_status).toBe('scheduled')
    expect(new Date(h.meet_greet_at).toISOString()).toBe('2026-12-05T15:00:00.000Z')
    const req = (await db().query(`select status, household_id from public.meet_greet_requests where id = $1`, [requestId])).rows[0]
    expect(req).toEqual({ status: 'scheduled', household_id: householdId })
    const out = (await db().query(`select kind, data from public.notification_outbox where user_id = $1 and kind = 'meet_greet_confirmed'`, [ownerId])).rows
    expect(out).toHaveLength(1)
    expect(new Date(out[0].data.at).toISOString()).toBe('2026-12-05T15:00:00.000Z')
    expect((await audits(householdId))[0]).toMatchObject({ actor_id: adminId, action: 'household_meet_greet', before: { status: 'none' }, after: { status: 'scheduled' } })
    // The existing request function wrote its own audit row too.
    const reqAudit = (await db().query(`select action, after from public.audit_log where entity_id = $1`, [requestId])).rows
    expect(reqAudit).toEqual([{ action: 'meet_greet_status', after: { status: 'scheduled' } }])
  })

  it('marks the meet and greet done and the access test passed', async () => {
    as(adminId)
    expect(await setHouseholdMeetGreet(householdId, 'done')).toEqual({ ok: true })
    expect(await setAccessTestPassed(householdId, true, 'Lockbox worked')).toEqual({ ok: true })
    const h = (await db().query(`select meet_greet_status, access_test_passed from public.households where id = $1`, [householdId])).rows[0]
    expect(h).toEqual({ meet_greet_status: 'done', access_test_passed: true })
    expect((await db().query(`select status from public.meet_greet_requests where id = $1`, [requestId])).rows[0].status).toBe('done')
    const a = await audits(householdId)
    expect(a.at(-1)).toMatchObject({ action: 'household_access_test', before: { access_test_passed: false }, after: { access_test_passed: true } })
  })

  it('saves internal notes with an audit row', async () => {
    as(adminId)
    expect(await saveHouseholdNotes(householdId, 'Gate sticks. Lift and push.')).toEqual({ ok: true })
    expect((await db().query(`select admin_notes from public.households where id = $1`, [householdId])).rows[0].admin_notes).toBe('Gate sticks. Lift and push.')
    expect((await audits(householdId)).at(-1)).toMatchObject({ action: 'household_notes', before: { admin_notes: null }, after: { admin_notes: 'Gate sticks. Lift and push.' } })
    expect((await loadCustomer(adminId, householdId))?.household.adminNotes).toBe('Gate sticks. Lift and push.')
  })
})
