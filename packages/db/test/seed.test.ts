import { afterAll, describe, expect, it } from 'vitest'
import { generateKey, keyringFromEnv } from '@opc/core/crypto'
import { seed } from '../src/seed'
import { pool, sql } from './helpers'

afterAll(() => pool.end())

describe('seed (WP-0.6)', () => {
  it('loads the full data set and runs twice without error', async () => {
    const keyring = keyringFromEnv({ ACCESS_KEY: generateKey(), ACCESS_KEY_ID: 'seed' })
    const c = await pool.connect()
    try {
      const first = await seed(c, { keyring })
      const again = await seed(c, { keyring })
      expect(first).toEqual({ users: 19, dogs: 20, shifts: 40 })
      expect(again).toEqual(first)
    } finally {
      c.release()
    }
    const n = async (q: string) => (await sql(q)).rows[0].n as number
    expect(await n(`select count(*)::int n from public.profiles where demo and role = 'walker'`)).toBe(6)
    expect(await n(`select count(*)::int n from public.profiles where demo and role = 'walker' and status = 'pending'`)).toBe(1)
    expect(await n(`select count(*)::int n from public.profiles where demo and role = 'walker' and status = 'deactivated'`)).toBe(1)
    expect(await n(`select count(*)::int n from public.profiles where demo and role = 'owner'`)).toBe(12)
    expect(await n(`select count(distinct size_class)::int n from public.dogs where name like 'Test Dog %'`)).toBe(4)
    expect(await n(`select count(distinct state)::int n from public.shifts s join public.profiles p on p.id = (select owner_id from public.households where id = s.household_id) where p.demo`)).toBe(8)
    expect(await n(`select count(*)::int n from public.intake_progress i join public.households h on h.id = i.household_id join public.profiles p on p.id = h.owner_id where p.demo`)).toBe(10)
    expect(await n(`select max(c)::int n from (select count(*) c from public.strikes s join public.profiles p on p.id = s.walker_id where p.demo group by walker_id) x`)).toBe(2)
    expect(await n(`select count(*)::int n from public.holidays`)).toBeGreaterThanOrEqual(12)
  })
})
