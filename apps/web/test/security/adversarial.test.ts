import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { approvedWalker, as, createUser, openShift, ownerWithDog, pool, refused, rpc, sql } from '../../../../packages/db/test/helpers'

/**
 * S-05 adversarial review. Each test is one attempt to get data or change something the caller must not, and
 * must fail. Attempts go straight at the database as a Supabase client would (an access token reaches
 * PostgREST with the caller's role), and through the app's own routes and actions where those exist.
 * docs/security-review.md lists every attempt, how it was tried and the result.
 */

const asService = <T>(fn: Parameters<typeof as<T>>[1]) => as({ uid: null, role: 'service_role' }, fn)
/** A transaction as a Supabase access token with these claims would run it through PostgREST. */
async function withClaims<T>(claims: Record<string, unknown>, fn: (c: Awaited<ReturnType<typeof pool.connect>>) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query('set local role authenticated')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', ...claims })])
    return await fn(c)
  } finally {
    await c.query('rollback').catch(() => {})
    c.release()
  }
}
const one = async (text: string, params: unknown[] = []) => (await sql(text, params)).rows[0]

let A: Awaited<ReturnType<typeof ownerWithDog>>
let B: Awaited<ReturnType<typeof ownerWithDog>>
let w1: string
let w2: string
let admin: string

beforeAll(async () => {
  A = await ownerWithDog('Ann')
  B = await ownerWithDog('Ben')
  w1 = await approvedWalker('Wil')
  w2 = await approvedWalker('Wes')
  admin = await createUser('admin', 'Ada')
})

const claimed = async (hh: string, dog: string, walker: string, hoursOut = 12) => {
  const id = await openShift(hh, dog, hoursOut)
  await sql(`update public.shifts set state = 'claimed', walker_id = $2, claimed_at = now() where id = $1`, [id, walker])
  return id
}

describe('system steps (finding 1)', () => {
  it('refuses an owner who cancels another household walk with a weather hold credit', async () => {
    const s = await openShift(B.hh, B.dog, 72)
    await refused(as(A.owner, (c) => c.query(`select public.weather_hold_cancel_shift($1, null, 'admin')`, [s])))
    await refused(as(B.owner, (c) => c.query(`select public.weather_hold_cancel_shift($1, null, 'admin')`, [s])))
    expect((await one(`select state from public.shifts where id = $1`, [s])).state).toBe('open')
    expect((await one(`select count(*)::int n from public.credit_ledger where shift_id = $1`, [s])).n).toBe(0)
  })

  it('refuses a walker who releases another walker, or voids their own strikes, through the injury release', async () => {
    const s = await claimed(B.hh, B.dog, w2)
    await refused(as(w1, (c) => c.query(`select public.incident_release_walker($1, $2, null)`, [randomUUID(), w2])))
    expect((await one(`select state, walker_id from public.shifts where id = $1`, [s]))).toEqual({ state: 'claimed', walker_id: w2 })
    const late = await openShift(A.hh, A.dog, 96)
    await sql(`insert into public.strikes (walker_id, kind, shift_id) values ($1, 'late_cancel', $2)`, [w1, late])
    await sql(`insert into public.deductions (walker_id, amount_cents, reason, shift_id) values ($1, 500, 'late_cancel', $2)`, [w1, late])
    await refused(as(w1, (c) => c.query(`select public.incident_release_walker($1, $2, $3)`, [randomUUID(), w1, late])))
    expect((await one(`select voided_at from public.strikes where shift_id = $1`, [late])).voided_at).toBeNull()
    expect((await one(`select waived_at from public.deductions where shift_id = $1`, [late])).waived_at).toBeNull()
  })

  it('refuses the weather sweep and a hold apply from a signed-in user, and still runs them for the server', async () => {
    const hold = (await one(`insert into public.weather_holds (starts_at, ends_at, reason) values (now() + interval '100 days', now() + interval '101 days', 'Ice') returning id`)).id
    for (const who of [A.owner, w1, admin]) {
      await refused(as(who, (c) => c.query(`select public.apply_weather_holds()`)))
      await refused(as(who, (c) => c.query(`select public.weather_hold_apply($1, 'admin')`, [hold])))
    }
    expect(await asService(async (c) => (await c.query(`select public.apply_weather_holds() r`)).rows[0].r)).toEqual(expect.objectContaining({ cancelled: expect.any(Number) }))
  })

  it('still lets an admin declare a hold, which cancels and credits the walks inside it', async () => {
    const s = await openShift(A.hh, A.dog, 24 * 20)
    const start = (await one(`select scheduled_start from public.shifts where id = $1`, [s])).scheduled_start as Date
    const r = await rpc(admin, 'declare_weather_hold', [new Date(start.getTime() - 3600_000), new Date(start.getTime() + 3600_000), 'Ice storm', null])
    expect(r).toMatchObject({ ok: true })
    expect((await one(`select state from public.shifts where id = $1`, [s])).state).toBe('cancelled')
  })
})

describe('support tickets (finding 2)', () => {
  it('refuses a signed-in user who opens a ticket in another account name, about that account walk', async () => {
    const s = await claimed(B.hh, B.dog, w2)
    const id = randomUUID()
    await refused(
      as(A.owner, (c) =>
        c.query(`select public.support_open_ticket($1, $2, 'Ben', 'attacker@example.test', 'billing', 'Change my card', 'Please', $3, '{}')`, [id, B.owner, s]),
      ),
    )
    expect((await one(`select count(*)::int n from public.support_tickets where id = $1`, [id])).n).toBe(0)
  })

  it('still opens a ticket for the server, which takes the user from the session', async () => {
    const id = randomUUID()
    const r = await asService(async (c) => (await c.query(`select public.support_open_ticket($1, $2, 'Ann', 'ann@example.test', 'other', 'Hi', 'Hello', null, '{}') r`, [id, A.owner])).rows[0].r)
    expect(r).toMatchObject({ ok: true })
  })
})

describe('profile fields the server sets (finding 3)', () => {
  const update = (who: string, set: string, params: unknown[] = []) => as(who, (c) => c.query(`update public.profiles set ${set} where id = $1`, [who, ...params]))

  it('refuses a walker who copies an applicant email to be approved in their place', async () => {
    const intruder = await createUser('walker', 'Ivy')
    const app = (await one(`insert into public.walker_interest (name, email, phone) values ('Real Applicant', 'real.applicant@example.test', '937-555-0100') returning id`)).id
    await refused(update(intruder, `email = 'real.applicant@example.test'`))
    const r = await rpc(admin, 'admin_decide_application', [app, 'approved', 'Background check clear'])
    expect(r).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect((await one(`select approved_at from public.walker_profiles where user_id = $1`, [intruder])).approved_at).toBeNull()
  })

  it('refuses a user who sets their own sign-in time, deletion mark or demo flag', async () => {
    await refused(update(A.owner, `last_sign_in_at = now()`))
    await refused(update(A.owner, `deleted_at = now()`))
    await refused(update(A.owner, `demo = true`))
    await refused(update(w1, `email = 'someone.else@example.test'`))
  })

  it('still lets a user edit their own name and phone, and the server stamp a sign-in', async () => {
    await update(A.owner, `first_name = 'Annie', phone = '937-555-0199'`)
    expect((await one(`select first_name from public.profiles where id = $1`, [A.owner])).first_name).toBe('Annie')
    await asService((c) => c.query(`update public.profiles set last_sign_in_at = now() where id = $1`, [A.owner]))
  })
})

describe('admin second factor in the database (finding 4)', () => {
  const households = (claims: Record<string, unknown>) => withClaims(claims, async (c) => (await c.query(`select count(*)::int n from public.households`)).rows[0].n as number)

  it('refuses an admin token that has only the password step (aal1)', async () => {
    expect(await households({ sub: admin, aal: 'aal1' })).toBe(1)
    const r = await withClaims({ sub: admin, aal: 'aal1' }, async (c) => (await c.query(`select public.admin_grant_credit($1, 5000, 'goodwill', 'free money', null) r`, [A.hh])).rows[0].r)
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await withClaims({ sub: admin, aal: 'aal1' }, async (c) => (await c.query(`select public.is_admin() a`)).rows[0].a)).toBe(false)
  })

  it('accepts an admin token with the second factor, and the web server, which checked it before the call', async () => {
    expect(await households({ sub: admin, aal: 'aal2' })).toBeGreaterThan(2)
    expect(await households({ sub: admin })).toBeGreaterThan(2)
  })
})

describe('dog files from another household (finding 5)', () => {
  it('refuses an owner row that names another household file, so the read route never serves it', async () => {
    const theirs = `${B.hh}/${B.dog}/${randomUUID()}.pdf`
    await sql(`insert into public.dog_files (dog_id, kind, path) values ($1, 'vaccine_record', $2)`, [B.dog, theirs])
    await refused(as(A.owner, (c) => c.query(`insert into public.dog_files (dog_id, kind, path) values ($1, 'vaccine_record', $2)`, [A.dog, theirs])))
    const mine = (await one(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2) returning id`, [A.dog, `${A.hh}/${A.dog}/${randomUUID()}.jpg`])).id
    await refused(as(A.owner, (c) => c.query(`update public.dog_files set path = $2 where id = $1`, [mine, theirs])))
    const { canReadPath } = await import('@/server/files')
    expect(await canReadPath(A.owner, theirs)).toBe(false)
    expect(await canReadPath(B.owner, theirs)).toBe(true)
  })

  it('still records an upload inside the owner own folder', async () => {
    await as(A.owner, (c) => c.query(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2)`, [A.dog, `${A.hh}/${A.dog}/${randomUUID()}.jpg`]))
    await refused(as(A.owner, (c) => c.query(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2)`, [A.dog, `${A.hh}/${A.dog}/../x.jpg`])))
  })
})

describe('small leaks about other walks and accounts (finding 6)', () => {
  const val = (who: string, q: string, params: unknown[]) => as(who, async (c) => (await c.query(q, params)).rows[0]?.v ?? null)

  it('refuses the owner id of a walk on the board to a walker who has not claimed it', async () => {
    const s = await openShift(B.hh, B.dog, 72)
    await refused(val(w1, `select public.shift_owner($1) v`, [s]))
    expect(await asService(async (c) => (await c.query(`select public.shift_owner($1) v`, [s])).rows[0].v)).toBe(B.owner)
  })

  it('answers the arrival time only to the walk owner, its walker and admins', async () => {
    const s = await claimed(B.hh, B.dog, w2)
    await sql(`update public.shifts set state = 'arrived', arrived_at = now() where id = $1`, [s])
    expect(await val(A.owner, `select public.shift_arrived_at($1) v`, [s])).toBeNull()
    expect(await val(w1, `select public.shift_arrived_at($1) v`, [s])).toBeNull()
    expect(await val(B.owner, `select public.shift_arrived_at($1) v`, [s])).not.toBeNull()
    expect(await val(w2, `select public.shift_arrived_at($1) v`, [s])).not.toBeNull()
    expect(await val(admin, `select public.shift_arrived_at($1) v`, [s])).not.toBeNull()
  })

  it('tells a walker why they cannot claim, but nothing about another walker', async () => {
    await sql(`update public.profiles set status = 'deactivated' where id = $1`, [w2])
    expect(await val(w1, `select public.walker_claim_block($1) v`, [w2])).toBe('FORBIDDEN')
    expect(await val(admin, `select public.walker_claim_block($1) v`, [w2])).toBe('DEACTIVATED')
    expect(await val(w1, `select public.walker_claim_block($1) v`, [w1])).toBeNull()
    await sql(`update public.profiles set status = 'active' where id = $1`, [w2])
  })
})

describe('functions a signed-in user can call', () => {
  // Helpers that read only data every signed-in user may read anyway, and wrappers whose inner function checks.
  const READ_ONLY_OR_WRAPPER = ['admin_assign_offer', 'cfg', 'cfg_int', 'cfg_num', 'in_weather_hold', 'report_incident']
  // Functions still open to signed-in users without a caller check (empty once finding 6 was fixed).
  const OPEN: string[] = []

  it('lets anon call none', async () => {
    const r = await sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`)
    expect(r.rows).toEqual([])
  })

  it('has every security definer function that a signed-in user can call check who is calling', async () => {
    const r = await sql(`
      select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
         and has_function_privilege('authenticated', p.oid, 'execute')
         and p.prosrc !~ '(auth\\.uid\\(\\)|is_admin\\(\\)|my_role\\(\\)|my_household_id\\(\\)|is_business_owner\\(\\))'
       order by 1`)
    expect(r.rows.map((x) => x.proname).filter((n) => !READ_ONLY_OR_WRAPPER.includes(n))).toEqual(OPEN)
  })
})
