import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
  headers: async () => new Headers(),
}))

const { db } = await import('@/lib/db')
const { loadOwnerHome } = await import('@/lib/owner')
const { sectionFor } = await import('@/components/owner/nav')

const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows
async function owner(email: string) {
  const id = (
    await q(
      `insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"O","role":"owner"}') returning id`,
      [email],
    )
  )[0].id as string
  const household = (await q(`select id from public.households where owner_id = $1`, [id]))[0]
    .id as string
  return {
    id,
    household,
    session: {
      userId: id,
      role: 'owner' as const,
      status: 'active' as const,
      email,
      firstName: 'O',
    },
  }
}

let fresh: Awaited<ReturnType<typeof owner>>
let complete: Awaited<ReturnType<typeof owner>>
let planned: Awaited<ReturnType<typeof owner>>
let other: Awaited<ReturnType<typeof owner>>

beforeAll(async () => {
  fresh = await owner('home-new@example.test')
  complete = await owner('home-done@example.test')
  planned = await owner('home-plan@example.test')
  other = await owner('home-other@example.test')
  const svc = (await q(`select id from public.services where code = 'walk30'`))[0].id
  for (const o of [complete, planned, other]) {
    await q(
      `insert into public.intake_progress (household_id, step, completed_steps, completed_at) values ($1, 8, '{1,2,3,4,5,6,7,8}', now())
       on conflict (household_id) do update set step = 8, completed_steps = '{1,2,3,4,5,6,7,8}', completed_at = now()`,
      [o.household],
    )
    const dog = (
      await q(`insert into public.dogs (household_id, name) values ($1, 'Biscuit') returning id`, [
        o.household,
      ])
    )[0].id
    const shift = (
      await q(
        `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents)
         values ($1, $2, 'one_off', now() + interval '1 day', 30, 40, array[$3::uuid], 1, 'medium', 2800) returning id`,
        [o.household, svc, dog],
      )
    )[0].id
    await q(
      `insert into public.walk_updates (shift_id, kind, photo_path, note) values ($1::uuid, 'halfway', $1::text || '/halfway.jpg', 'Happy sniffing')`,
      [shift],
    )
  }
  const plan = (
    await q(
      `insert into public.plans (household_id, status, min_end_at) values ($1, 'active', now() + interval '28 days') returning id`,
      [planned.household],
    )
  )[0].id
  const dogs = (
    await q(`select id from public.dogs where household_id = $1`, [planned.household])
  ).map((r) => r.id)
  for (const wd of [1, 3])
    await q(
      `insert into public.plan_visits (plan_id, service_id, weekday, start_local_time, dog_ids) values ($1, $2, $3, '09:00', $4)`,
      [plan, svc, wd, dogs],
    )
})

describe('owner home (WP-2.2)', () => {
  it('a new owner sees an unfinished profile and nothing booked', async () => {
    const h = await loadOwnerHome(fresh.session)
    expect(h).toMatchObject({
      dogCount: 0,
      nextWalk: null,
      plan: null,
      gallery: [],
      creditCents: 0,
    })
    expect(h?.intake.completedAt).toBeNull()
  })

  it('a complete owner sees the next walk and the photo gallery', async () => {
    const h = await loadOwnerHome(complete.session)
    expect(h?.intake.completedAt).not.toBeNull()
    expect(h?.nextWalk).toMatchObject({ dogNames: ['Biscuit'], state: 'open' })
    expect(h?.gallery[0]).toMatchObject({ kind: 'halfway', note: 'Happy sniffing', dogNames: ['Biscuit'] })
    expect(h?.plan).toBeNull()
  })

  it('an owner with a plan sees it with its visits a week', async () => {
    const h = await loadOwnerHome(planned.session)
    expect(h?.plan).toMatchObject({ status: 'active', visitsPerWeek: 2 })
  })

  it("never shows another household's walks", async () => {
    const h = await loadOwnerHome(fresh.session)
    expect(h?.nextWalk).toBeNull()
    expect(h?.householdId).toBe(fresh.household)
  })
})

describe('owner navigation', () => {
  it('maps paths to sections', () => {
    expect(sectionFor('/app')).toBe('home')
    expect(sectionFor('/app/walks/abc/live')).toBe('walks')
    expect(sectionFor('/app/credit')).toBe('billing')
    expect(sectionFor('/app/household')).toBe('account')
  })
})
