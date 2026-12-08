import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { approvedWalker, as, createUser, openShift, ownerWithDog, pool, refused, rpc, sql } from './helpers'

afterAll(() => pool.end())

const count = (uid: string | null, table: string, where = 'true', params: unknown[] = []) =>
  as(uid, async (c) => (await c.query(`select count(*)::int n from public.${table} where ${where}`, params)).rows[0].n as number)

let a: Awaited<ReturnType<typeof ownerWithDog>>
let b: Awaited<ReturnType<typeof ownerWithDog>>
let walker: string
let other: string
let admin: string
let shiftA: string
let openB: string

beforeAll(async () => {
  a = await ownerWithDog('Alice')
  b = await ownerWithDog('Bea')
  walker = await approvedWalker('Wes')
  other = await approvedWalker('Ola')
  admin = await createUser('admin')
  for (const h of [a, b]) {
    await sql(
      `insert into public.home_access (household_id, method, door_code_enc, parking_notes) values ($1, 'door_code', 'v1:k1:n:c:t', 'Drive')`,
      [h.hh],
    )
  }
  shiftA = await openShift(a.hh, a.dog, 60)
  openB = await openShift(b.hh, b.dog, 60)
  await rpc(walker, 'claim_shift', [shiftA])
})

describe('anon', () => {
  it('reads the catalog and nothing private', async () => {
    expect(await count(null, 'services')).toBe(5)
    for (const t of ['profiles', 'households', 'dogs', 'shifts', 'home_access', 'config', 'credit_ledger', 'orders']) {
      expect(await count(null, t), t).toBe(0)
    }
  })
  it('cannot call any function', async () => {
    await refused(rpc(null, 'board_shifts'))
    await refused(as(null, (c) => c.query(`select public.credit_balance($1)`, [a.hh])))
  })
  it('cannot write', async () => {
    await refused(as(null, (c) => c.query(`insert into public.meet_greet_requests (name, email) values ('x', 'x@y.z')`)), /row-level security|violates|null value/)
  })
})

describe('owner', () => {
  it('sees only their own household, dogs, shifts and access notes', async () => {
    expect(await count(a.owner, 'households')).toBe(1)
    expect(await count(a.owner, 'dogs')).toBe(1)
    expect(await count(a.owner, 'shifts', 'household_id = $1', [b.hh])).toBe(0)
    expect(await count(a.owner, 'home_access')).toBe(1)
    expect(await count(a.owner, 'profiles')).toBe(1)
  })
  it('cannot read the walker profile, dog ratings or other owners', async () => {
    expect(await count(a.owner, 'profiles', 'id = $1', [walker])).toBe(0)
    expect(await count(a.owner, 'walker_profiles')).toBe(0)
    expect(await count(a.owner, 'dog_ratings')).toBe(0)
  })
  it('sees the walker as first name and photo only', async () => {
    const r = await rpc(a.owner, 'owner_walker_card', [shiftA])
    expect(r.data.walker).toEqual({ id: walker, first_name: 'Wes', avatar_path: null })
    expect(await rpc(b.owner, 'owner_walker_card', [shiftA])).toMatchObject({ code: 'FORBIDDEN' })
  })
  it('cannot change server-set household fields or their role', async () => {
    await refused(as(a.owner, (c) => c.query(`update public.households set in_service_area = false where id = $1`, [a.hh])))
    await refused(as(a.owner, (c) => c.query(`update public.profiles set role = 'admin' where id = $1`, [a.owner])))
    await as(a.owner, (c) => c.query(`update public.households set address2 = 'Apt 2' where id = $1`, [a.hh]))
  })
  it('cannot write shifts, credits or orders directly', async () => {
    await as(a.owner, (c) => c.query(`update public.shifts set customer_price_cents = 1 where id = $1`, [shiftA]))
    expect((await sql(`select customer_price_cents from public.shifts where id = $1`, [shiftA])).rows[0].customer_price_cents).toBe(2800)
    await refused(as(a.owner, (c) => c.query(`insert into public.credit_ledger (household_id, delta_cents, reason) values ($1, 5000, 'goodwill')`, [a.hh])))
    await refused(as(a.owner, (c) => c.query(`insert into public.orders (household_id, kind, amount_cents) values ($1, 'one_off', 0)`, [a.hh])))
  })
  it('cannot call system functions', async () => {
    await refused(as(a.owner, (c) => c.query(`select public.grant_credit($1, 5000, 'goodwill')`, [a.hh])))
    await refused(as(a.owner, (c) => c.query(`select public.claim_shift_internal($1, $2)`, [openB, a.owner])))
  })
})

describe('walker', () => {
  it('never reads home_access, even for a claimed walk', async () => {
    expect(await count(walker, 'home_access')).toBe(0)
    const detail = await rpc(walker, 'walker_shift_detail', [shiftA])
    expect(JSON.stringify(detail)).not.toMatch(/v1:k1|door_code_enc/)
    expect(detail.data.access_method).toBe('door_code')
    expect(detail.data.shift.customer_price_cents).toBeUndefined()
  })
  it('sees the board without addresses or owner details', async () => {
    const board = await as(other, async (c) => (await c.query(`select * from public.board_shifts()`)).rows)
    const row = board.find((r) => r.id === openB)
    expect(row).toBeDefined()
    expect(Object.keys(row)).not.toEqual(expect.arrayContaining(['household_id']))
    expect(board.find((r) => r.id === shiftA)).toBeUndefined()
    expect(await count(other, 'shifts', 'id = $1', [openB])).toBe(0)
    expect(await count(other, 'households')).toBe(0)
  })
  it('sees dogs and routes only for walks they hold', async () => {
    expect(await count(walker, 'dogs')).toBe(1)
    expect(await count(other, 'dogs')).toBe(0)
    expect(await rpc(other, 'walker_shift_detail', [shiftA])).toMatchObject({ code: 'FORBIDDEN' })
  })
  it('pending walkers cannot see the board', async () => {
    const pending = await createUser('walker')
    expect(await as(pending, async (c) => (await c.query(`select * from public.board_shifts()`)).rowCount)).toBe(0)
  })
  it('cannot approve themselves or edit strikes', async () => {
    await refused(as(walker, (c) => c.query(`update public.walker_profiles set payouts_enabled = true where user_id = $1`, [walker])))
    await sql(`insert into public.strikes (walker_id, kind) values ($1, 'late_cancel')`, [other])
    await as(other, (c) => c.query(`delete from public.strikes where walker_id = $1`, [other]))
    expect((await sql(`select count(*)::int n from public.strikes where walker_id = $1`, [other])).rows[0].n).toBe(1)
    await as(walker, (c) => c.query(`update public.walker_profiles set bio = 'Hi' where user_id = $1`, [walker]))
  })
})

describe('admin', () => {
  it('sees everything', async () => {
    expect(await count(admin, 'households')).toBeGreaterThanOrEqual(2)
    expect(await count(admin, 'home_access')).toBeGreaterThanOrEqual(2)
    expect(await count(admin, 'audit_log')).toBeGreaterThanOrEqual(0)
  })
})

describe('append-only and integrity', () => {
  it('audit_log and shift_events refuse update and delete, even for the service role', async () => {
    await refused(sql(`update public.shift_events set event = 'x'`), /append only/)
    await sql(`insert into public.audit_log (action, entity, entity_id) values ('test', 'test', '1')`)
    await refused(sql(`delete from public.audit_log`), /append only/)
    await refused(as({ uid: null, role: 'service_role' }, (c) => c.query(`delete from public.shift_events`)), /append only/)
  })
  it('credit balance never goes below zero under 50 parallel applications', async () => {
    const { hh } = await ownerWithDog()
    await sql(`select public.grant_credit($1, 1000, 'goodwill')`, [hh])
    const order = (
      await sql(`insert into public.orders (household_id, kind, amount_cents) values ($1, 'one_off', 5000) returning id`, [hh])
    ).rows[0].id
    const applied = await Promise.all(
      Array.from({ length: 50 }, () => as({ uid: null, role: 'service_role' }, async (c) => (await c.query(`select public.apply_credits($1, 100, $2) n`, [hh, order])).rows[0].n as number)),
    )
    expect(applied.reduce((x, y) => x + y, 0)).toBe(1000)
    expect((await sql(`select public.credit_balance($1) b`, [hh])).rows[0].b).toBe(0)
    await refused(sql(`insert into public.credit_ledger (household_id, delta_cents, reason) values ($1, -1, 'admin_adjust')`, [hh]), /below zero/)
  })
  it('a resolved incident cannot change', async () => {
    const w = await approvedWalker()
    const ad = await createUser('admin')
    const r = await rpc(w, 'report_incident', [null, 'other', 'info', 'Loose dog nearby', []])
    const id = r.data.incident_id
    expect(await rpc(ad, 'resolve_incident', [id, 'Handled', false])).toMatchObject({ ok: true })
    expect(await rpc(ad, 'resolve_incident', [id, 'Again', false])).toMatchObject({ code: 'RESOLVED_IMMUTABLE' })
    await refused(sql(`update public.incidents set note = 'x' where id = $1`, [id]), /RESOLVED_IMMUTABLE/)
  })
  it('home_access only stores encrypted values', async () => {
    const { hh } = await ownerWithDog()
    await refused(sql(`insert into public.home_access (household_id, method, door_code_enc) values ($1, 'door_code', '1234')`, [hh]), /check/)
  })
})

describe('every table has row-level security', () => {
  it('none are left open', async () => {
    const r = await sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)
    expect(r.rows).toEqual([])
  })
})
