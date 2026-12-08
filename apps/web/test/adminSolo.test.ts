import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createUser, ownerWithDog, openShift, sql } from '../../../packages/db/test/helpers'

// Solo admin fixes: "Fix it for me" on the dashboard makes the admin the walker, and "Put it on my list" on
// the schedule claims an open walk for them through the normal claim checks.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.8.0.7' }),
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

const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { setMeUpAsWalkerAction, takeWalkAction } = await import('@/server/adminSolo')
const { bookingHealth } = await import('@/server/bookingHealth')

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

let boss: string

beforeAll(async () => {
  boss = await createUser('admin', 'Sam')
  jar.set(DEV_COOKIE, signDev(boss))
  await sql(
    `update public.config set value = jsonb_set(value, '{enabled}', 'true') where key = 'solo'`,
  )
})

describe('solo admin fixes', () => {
  it('Fix it for me makes the admin the walker with default hours and a starting point', async () => {
    expect((await bookingHealth()).missing).toContain('walker_profile')
    expect(await redirectOf(setMeUpAsWalkerAction())).toBe('/walker/availability?setup=1')
    expect((await bookingHealth()).missing).toEqual([])
    expect(
      (await sql(`select count(*)::int n from public.availability where walker_id = $1`, [boss]))
        .rows[0].n,
    ).toBe(7)
    expect(
      (
        await sql(
          `select home_lat is not null as placed from public.walker_profiles where user_id = $1`,
          [boss],
        )
      ).rows[0].placed,
    ).toBe(true)
    expect(
      (
        await sql(`select 1 from public.audit_log where action = 'solo_setup' and actor_id = $1`, [
          boss,
        ])
      ).rowCount,
    ).toBe(1)
  })

  it('running it again keeps hours the admin already set', async () => {
    await sql(`delete from public.availability where walker_id = $1 and weekday <> 1`, [boss])
    await sql(
      `update public.availability set start_local_time = '09:00', end_local_time = '15:00' where walker_id = $1`,
      [boss],
    )
    await redirectOf(setMeUpAsWalkerAction())
    expect(
      (
        await sql(
          `select weekday, start_local_time::text s from public.availability where walker_id = $1`,
          [boss],
        )
      ).rows,
    ).toEqual([{ weekday: 1, s: '09:00:00' }])
  })

  it('Put it on my list claims an open walk and comes back to it on the schedule', async () => {
    const { hh, dog } = await ownerWithDog('Olive')
    const id = await openShift(hh, dog, 30)
    // Solo claims new walks on insert; release it to make it open again, as a release or overlap would.
    await sql(
      `update public.shifts set walker_id = null, state = 'open', claimed_at = null where id = $1`,
      [id],
    )
    const to = await redirectOf(
      takeWalkAction(fd({ shiftId: id, back: '/admin/schedule?view=day&date=2026-12-09' })),
    )
    expect(to).toBe(`/admin/schedule?view=day&date=2026-12-09&shift=${id}&took=ok#walk`)
    expect(
      (await sql(`select walker_id, state::text from public.shifts where id = $1`, [id])).rows[0],
    ).toEqual({ walker_id: boss, state: 'claimed' })
  })

  it('a refused claim comes back with the reason, and an outside return address is ignored', async () => {
    const { hh, dog } = await ownerWithDog('Otto')
    const id = await openShift(hh, dog, 40)
    await sql(`update public.shifts set state = 'cancelled', walker_id = null where id = $1`, [id])
    const to = await redirectOf(
      takeWalkAction(fd({ shiftId: id, back: 'https://evil.example/admin/schedule' })),
    )
    expect(to).toMatch(new RegExp(`^/admin/schedule\\?shift=${id}&took=(?!ok#)`))
  })
})
