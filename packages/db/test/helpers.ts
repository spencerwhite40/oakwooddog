import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { inject } from 'vitest'
import { base } from './globalSetup'

export const pool = new pg.Pool({ ...base, database: process.env.OPC_TEST_DB ?? inject('dbName'), max: 60 })

export type Q = pg.PoolClient
export type Who = { uid: string | null; role?: 'anon' | 'authenticated' | 'service_role' }

/** Run fn as a Supabase client would: inside one transaction, with the role and JWT claims set. */
export async function as<T>(who: Who | string | null, fn: (c: Q) => Promise<T>): Promise<T> {
  const w: Who = typeof who === 'string' || who === null ? { uid: who } : who
  const role = w.role ?? (w.uid ? 'authenticated' : 'anon')
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query(`set local role ${role}`)
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(w.uid ? { sub: w.uid, role } : { role }),
    ])
    const out = await fn(c)
    await c.query('commit')
    return out
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}
export const asService = <T>(fn: (c: Q) => Promise<T>) => as({ uid: null, role: 'service_role' }, fn)

/** Superuser query, for test setup only. */
export const sql = (text: string, params: unknown[] = []) => pool.query(text, params)

/** Call an RPC that returns the jsonb result shape. */
export async function rpc(who: Who | string | null, fn: string, args: unknown[] = []) {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ')
  return as(who, async (c) => (await c.query(`select public.${fn}(${ph}) as r`, args)).rows[0].r)
}

export async function createUser(role: 'owner' | 'walker' | 'admin', first = 'Test'): Promise<string> {
  const id = randomUUID()
  await sql(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    `${id}@example.test`,
    { role: role === 'walker' ? 'walker' : 'owner', first_name: first },
  ])
  if (role === 'admin') await sql(`update public.profiles set role = 'admin' where id = $1`, [id])
  return id
}

export async function approvedWalker(first = 'Walker'): Promise<string> {
  const id = await createUser('walker', first)
  await sql(`update public.profiles set status = 'active' where id = $1`, [id])
  await sql(
    `update public.walker_profiles set approved_at = now(), agreement_version = 1, agreement_signed_at = now(),
       training_completed_at = now(), training_version = 1, home_lat = 39.7175, home_lng = -84.1700 where user_id = $1`,
    [id],
  )
  return id
}

export const HOME = { lat: 39.7181, lng: -84.1766 }

export async function ownerWithDog(first = 'Owner') {
  const owner = await createUser('owner', first)
  const hh = (
    await sql(
      `update public.households set address1 = '1 Oak Ave', city = 'Oakwood', state = 'OH', zip = '45419',
         lat = $2, lng = $3, in_service_area = true where owner_id = $1 returning id`,
      [owner, HOME.lat, HOME.lng],
    )
  ).rows[0].id as string
  const dog = (
    await sql(`insert into public.dogs (household_id, name, weight_lb) values ($1, 'Biscuit', 40) returning id`, [hh])
  ).rows[0].id as string
  return { owner, hh, dog }
}

export async function openShift(hh: string, dog: string, hoursOut = 48, extra: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    household_id: hh,
    service_id: (await sql(`select id from public.services where code = 'walk30'`)).rows[0].id,
    tier: 'one_off',
    scheduled_start: new Date(Date.now() + hoursOut * 3600_000).toISOString(),
    duration_min: 30,
    walker_minutes: 35,
    dog_ids: [dog],
    dog_count: 1,
    max_size_class: 'medium',
    customer_price_cents: 2800,
    posted_pay_cents: 1167,
    posted_rate_cents_per_hr: 2000,
    ...extra,
  }
  const keys = Object.keys(row)
  const res = await sql(
    `insert into public.shifts (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    Object.values(row),
  )
  return res.rows[0].id as string
}

export async function refused(p: Promise<unknown>, pattern = /permission denied|row-level security|FORBIDDEN/) {
  let err: unknown
  try {
    await p
  } catch (e) {
    err = e
  }
  if (!err) throw new Error('expected the database to refuse this')
  if (!pattern.test((err as Error).message)) throw err
}
