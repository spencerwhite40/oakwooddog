import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  approvedWalker,
  asService,
  createUser,
  ownerWithDog,
  openShift,
  sql,
} from '../../../packages/db/test/helpers'

// Before launch: removing the seed's demo accounts. Demo non-admin accounts and everything tied to them go;
// admins (even demo ones) and real customers stay; a real customer's walk made by a demo walker stops it.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.8.0.9' }),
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
const { demoDataSummary, purgeDemoDataAction } = await import('@/server/adminDemoData')

const as = (uid: string) => {
  jar.clear()
  jar.set(DEV_COOKIE, signDev(uid))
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
const exists = async (table: string, col: string, id: string) =>
  (await sql(`select 1 from public.${table} where ${col} = $1`, [id])).rowCount === 1

let boss: string
let demoWalker: string
let demoOwner: { owner: string; hh: string; dog: string }
let demoShift: string
let real: { owner: string; hh: string; dog: string }
let realShift: string

beforeAll(async () => {
  boss = await createUser('admin', 'Bo')
  demoWalker = await approvedWalker('Demo')
  demoOwner = await ownerWithDog('DemoOwner')
  real = await ownerWithDog('Real')
  // The seed marks its accounts demo; its admin is demo too but must never be removed.
  await sql(`update public.profiles set demo = true where id = any($1)`, [
    [boss, demoWalker, demoOwner.owner],
  ])
  await sql(`update public.walker_profiles set demo = true where user_id = $1`, [demoWalker])
  demoShift = await openShift(demoOwner.hh, demoOwner.dog, 24)
  await sql(
    `update public.shifts set walker_id = $2, state = 'claimed', claimed_at = now() where id = $1`,
    [demoShift, demoWalker],
  )
  realShift = await openShift(real.hh, real.dog, 30)
  // Append-only rows tied to the demo household, and one real row a demo account touched.
  await sql(
    `insert into public.credit_ledger (household_id, delta_cents, reason, created_by) values ($1, 500, 'goodwill', $2)`,
    [demoOwner.hh, boss],
  )
  await sql(
    `insert into public.credit_ledger (household_id, delta_cents, reason, created_by) values ($1, 300, 'goodwill', $2)`,
    [real.hh, demoWalker],
  )
})

describe('removing demo data before launch', () => {
  it('counts what would go without removing anything', async () => {
    as(boss)
    const s = await demoDataSummary()
    expect(s).toMatchObject({ people: 2, households: 1 })
    expect(s!.rows).toMatchObject({ profiles: 2, households: 1, shifts: 1, dogs: 1 })
    expect(await exists('shifts', 'id', demoShift)).toBe(true)
  })

  it('needs REMOVE typed to confirm', async () => {
    as(boss)
    expect(await redirectOf(purgeDemoDataAction(fd({ confirm: 'yes' })))).toBe(
      '/admin/team?demo=confirm#demo',
    )
    expect(await exists('profiles', 'id', demoWalker)).toBe(true)
  })

  it('stops, removing nothing, when a real customer has a walk by a demo walker', async () => {
    await sql(
      `update public.shifts set walker_id = $2, state = 'claimed', claimed_at = now() where id = $1`,
      [realShift, demoWalker],
    )
    as(boss)
    const to = await redirectOf(purgeDemoDataAction(fd({ confirm: 'REMOVE' })))
    expect(to).toMatch(/^\/admin\/team\?demo=error&why=.*real%20customers/)
    expect(await exists('profiles', 'id', demoWalker)).toBe(true)
    expect(await exists('households', 'id', demoOwner.hh)).toBe(true)
    await sql(
      `update public.shifts set walker_id = null, state = 'open', claimed_at = null where id = $1`,
      [realShift],
    )
  })

  it('removes demo accounts and their records, and keeps admins and real customers', async () => {
    as(boss)
    expect(await redirectOf(purgeDemoDataAction(fd({ confirm: 'remove' })))).toBe(
      '/admin/team?demo=removed&n=2#demo',
    )
    for (const id of [demoWalker, demoOwner.owner]) {
      expect(await exists('profiles', 'id', id)).toBe(false)
      expect((await sql(`select 1 from auth.users where id = $1`, [id])).rowCount).toBe(0)
    }
    expect(await exists('households', 'id', demoOwner.hh)).toBe(false)
    expect(await exists('shifts', 'id', demoShift)).toBe(false)
    expect(await exists('dogs', 'id', demoOwner.dog)).toBe(false)
    expect(
      (await sql(`select 1 from public.credit_ledger where household_id = $1`, [demoOwner.hh]))
        .rowCount,
    ).toBe(0)

    expect(await exists('profiles', 'id', boss)).toBe(true)
    expect(await exists('households', 'id', real.hh)).toBe(true)
    expect(await exists('shifts', 'id', realShift)).toBe(true)
    // The real customer's credit stays; only the by-line that named the demo account is cleared.
    expect(
      (
        await sql(
          `select delta_cents, created_by from public.credit_ledger where household_id = $1`,
          [real.hh],
        )
      ).rows,
    ).toEqual([{ delta_cents: 300, created_by: null }])
    expect((await sql(`select 1 from public.audit_log where action = 'demo_purge'`)).rowCount).toBe(
      1,
    )
    expect(await demoDataSummary()).toBeNull()
  })

  it('append-only tables stay append-only outside the purge', async () => {
    await expect(
      sql(`delete from public.credit_ledger where household_id = $1`, [real.hh]),
    ).rejects.toThrow(/append only/)
    // Setting the flag yourself does not open them: only the purge function's owner gets through.
    await expect(
      asService(async (c) => {
        await c.query(`select set_config('app.demo_purge', 'on', true)`)
        await c.query(`delete from public.credit_ledger where household_id = $1`, [real.hh])
      }),
    ).rejects.toThrow(/append only|permission denied/)
  })
})
