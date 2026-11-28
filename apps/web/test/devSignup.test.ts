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
const { DEV_COOKIE, signUp } = await import('@/lib/auth')

describe('dev sign-up', () => {
  it('creates an owner account and signs it in', async () => {
    jar.clear()
    const r = await signUp({ email: 'devsignup.new@example.test', password: 'long enough pw', role: 'owner', firstName: 'Ada', lastName: 'Park' })
    expect(r).toMatchObject({ ok: true })
    expect(jar.has(DEV_COOKIE)).toBe(true)
    const p = await db().query(
      `select p.role from public.profiles p join auth.users u on u.id = p.id where lower(u.email) = 'devsignup.new@example.test'`,
    )
    expect(p.rows[0]?.role).toBe('owner')
  })

  it('refuses an email that already has an account', async () => {
    const r = await signUp({ email: 'DevSignup.New@example.test', password: 'long enough pw', role: 'owner', firstName: 'Ada', lastName: 'Park' })
    expect(r).toMatchObject({ ok: false })
  })
})
