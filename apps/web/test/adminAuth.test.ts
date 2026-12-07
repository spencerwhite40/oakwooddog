import { beforeAll, describe, expect, it, vi } from 'vitest'

// next/headers cookies and next/navigation redirect, as the server sees them.
const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.9.9.9' }),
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
const { DEV_COOKIE, requireAdmin, signDev, signIn } = await import('@/lib/auth')
const { setMeetGreetStatus } = await import('@/server/adminActions')
const { seedAdmin } = await import('@opc/db')

async function user(email: string) {
  return (await db().query(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"T"}') returning id`, [email])).rows[0].id as string
}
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

let ownerId: string
let adminId: string
let requestId: string

beforeAll(async () => {
  ownerId = await user('owner-auth@example.test')
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'admin-auth@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
  requestId = (
    await db().query(
      `insert into public.meet_greet_requests (name, email, phone, address, dogs_text) values ('Pat', 'pat@example.test', '9375550100', '1 Main St', 'A beagle') returning id`,
    )
  ).rows[0].id
})

describe('admin routes (WP-1.7)', () => {
  it('sends a guest to the admin sign-in', async () => {
    as(null)
    expect(await redirectOf(requireAdmin())).toBe('/admin/signin')
  })

  it('sends an owner away from /admin to their own home', async () => {
    as(ownerId)
    expect(await redirectOf(requireAdmin())).toBe('/app')
  })

  it('lets an admin in', async () => {
    as(adminId)
    expect((await requireAdmin()).role).toBe('admin')
  })

  it('an owner cannot change a request status', async () => {
    as(ownerId)
    expect(await redirectOf(setMeetGreetStatus(requestId, 'contacted'))).toBe('/app')
    expect((await db().query(`select status from public.meet_greet_requests where id = $1`, [requestId])).rows[0].status).toBe('new')
  })

  it('an admin changes a request status and the change is audited', async () => {
    as(adminId)
    expect(await setMeetGreetStatus(requestId, 'scheduled', 'Saturday 10am')).toEqual({ ok: true })
    const row = (await db().query(`select status, notes from public.meet_greet_requests where id = $1`, [requestId])).rows[0]
    expect(row).toEqual({ status: 'scheduled', notes: 'Saturday 10am' })
    const audit = (await db().query(`select actor_id, before, after from public.audit_log where entity_id = $1`, [requestId])).rows
    expect(audit).toEqual([{ actor_id: adminId, before: { status: 'new' }, after: { status: 'scheduled' } }])
  })
})

describe('admin seed (WP-1.7)', () => {
  it('is safe to run twice and never leaves an empty household', async () => {
    const c = await db().connect()
    try {
      const again = await seedAdmin(c, 'ADMIN-auth@example.test', 'a-long-enough-password')
      expect(again).toEqual({ id: adminId, created: false, walks: false })
    } finally {
      c.release()
    }
    expect((await db().query(`select role from public.profiles where id = $1`, [adminId])).rows[0].role).toBe('admin')
    expect((await db().query(`select count(*)::int n from public.households where owner_id = $1`, [adminId])).rows[0].n).toBe(0)
  })

  it('refuses a short password', async () => {
    const c = await db().connect()
    try {
      await expect(seedAdmin(c, 'x@example.test', 'short')).rejects.toThrow(/12 characters/)
    } finally {
      c.release()
    }
  })
})

describe('sign in (A-02)', () => {
  it('routes by role and rejects unknown emails with one message', async () => {
    as(null)
    expect(await signIn('admin-auth@example.test', 'anything')).toEqual({ ok: true, role: 'admin' })
    expect(await signIn('nobody@example.test', 'anything')).toEqual({ ok: false, message: 'That email and password do not match.' })
  })
})
