import { describe, expect, it } from 'vitest'
import { ACCESS_KEY, call, claimAs, newWalker, one, q, readyOwner, shiftAt, tok, walkThrough } from './fixtures'
import { as, pool } from '../../../../packages/db/test/helpers'

// L12 Security: an owner cannot read another household, any dog rating, or any walker location before
// arrival; a walker cannot read access details outside the window; the board never returns an address (also
// field by field in L3); and every function in schema public refuses an anonymous call.

const { liveData } = await import('@/server/ownerWalks')
const { encrypt, keyringFromEnv } = await import('@opc/core/crypto')
const boardRoute = await import('@/app/api/walker/board/route')
const accessRoute = await import('@/app/api/walker/shifts/[id]/access/route')

/**
 * Functions meant to be callable without signing in. Each entry needs a reason. There are none today: the
 * public site's forms (contact, walker interest, area check) go through server actions that use the service
 * role, so the anon role has no execute right on any function in schema public (0010 revokes it from public
 * and anon, and default privileges keep it that way for later migrations).
 */
const PUBLIC_RPC_ALLOWLIST: Record<string, string> = {}

describe('L12 security', () => {
  it('keeps households, dog ratings, pre-arrival location and access details private', async () => {
    const a = await readyOwner({ first: 'Alice' })
    const b = await readyOwner({ first: 'Bea' })
    const w = await newWalker()
    const ring = keyringFromEnv({ ACCESS_KEY, ACCESS_KEY_ID: 'k1' })
    await q(`insert into public.home_access (household_id, method, lockbox_code_enc) values ($1, 'lockbox', $2) on conflict (household_id) do update set lockbox_code_enc = excluded.lockbox_code_enc`, [
      a.household,
      encrypt('9911', ring),
    ])
    const shift = await shiftAt(a.household, a.dogs, new Date(Date.now() + 48 * 3_600_000))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })

    // Another household is invisible to Bea, table by table.
    const seen = await as(b.id, async (c) => ({
      households: (await c.query(`select id from public.households where id = $1`, [a.household])).rowCount,
      dogs: (await c.query(`select id from public.dogs where household_id = $1`, [a.household])).rowCount,
      files: (await c.query(`select f.id from public.dog_files f where f.dog_id = any($1)`, [a.dogs])).rowCount,
      access: (await c.query(`select household_id from public.home_access where household_id = $1`, [a.household])).rowCount,
      shifts: (await c.query(`select id from public.shifts where household_id = $1`, [a.household])).rowCount,
      orders: (await c.query(`select id from public.orders where household_id = $1`, [a.household])).rowCount,
      credit: (await c.query(`select id from public.credit_ledger where household_id = $1`, [a.household])).rowCount,
      profile: (await c.query(`select id from public.profiles where id = $1`, [a.id])).rowCount,
    }))
    expect(seen).toEqual({ households: 0, dogs: 0, files: 0, access: 0, shifts: 0, orders: 0, credit: 0, profile: 0 })
    expect(await liveData(b.session, shift)).toBeNull()

    // Before arrival: no location for the owner, even with a row in the table.
    await q(`insert into public.location_points (shift_id, lat, lng, accuracy_m, recorded_at) values ($1, 39.72, -84.17, 5, now())`, [shift])
    const early = await as(a.id, async (c) => ({
      table: (await c.query(`select id from public.location_points where shift_id = $1`, [shift])).rowCount,
      fn: (await c.query(`select * from public.owner_live_points($1, null)`, [shift])).rowCount,
    }))
    expect(early).toEqual({ table: 0, fn: 0 })
    expect((await liveData(a.session, shift))!.points).toEqual([])
    await q(`delete from public.location_points where shift_id = $1`, [shift])

    // The walk, with a dog rating; the owner reads no dog rating, not even for their own dog.
    await walkThrough(shift, w, a.dogs)
    expect((await one(`select count(*)::int n from public.dog_ratings where shift_id = $1`, [shift])).n).toBe(1)
    for (const owner of [a, b]) expect(await as(owner.id, async (c) => (await c.query(`select * from public.dog_ratings`)).rowCount)).toBe(0)
    // After arrival the owner sees the route, Bea never does.
    expect(await as(a.id, async (c) => (await c.query(`select * from public.owner_live_points($1, null)`, [shift])).rowCount)).toBeGreaterThan(0)
    expect(await as(b.id, async (c) => (await c.query(`select * from public.owner_live_points($1, null)`, [shift])).rowCount)).toBe(0)

    // Access details: the walker reads them inside the window, never outside it; nobody reads the table.
    expect((await call(accessRoute.POST, { token: tok(w), id: shift, body: {} })).json.ok).toBe(true)
    const stranger = await newWalker({ first: 'Snoop' })
    expect((await call(accessRoute.POST, { token: tok(stranger), id: shift, body: {} })).status).toBe(403)
    await q(`update public.shifts set completed_at = now() - interval '25 hours' where id = $1`, [shift])
    const late = await call(accessRoute.POST, { token: tok(w), id: shift, body: {} })
    expect({ status: late.status, code: late.json.code }).toEqual({ status: 409, code: 'ACCESS_WINDOW_CLOSED' })
    expect(late.text).not.toContain('9911')
    expect(await as(w, async (c) => (await c.query(`select * from public.home_access`)).rowCount)).toBe(0)

    // The board never returns an address.
    const board = await call(boardRoute.GET, { token: tok(stranger) })
    expect(board.text).not.toMatch(/Oak Ave|45419|lockbox|9911/i)
  })

  it('refuses an anonymous call to every function in schema public', async () => {
    const fns = (
      await pool.query(
        `select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) args, p.prorettype = 'trigger'::regtype as is_trigger, p.provariadic <> 0 as variadic,
                has_function_privilege('anon', p.oid, 'execute') anon_exec, has_function_privilege('authenticated', p.oid, 'execute') auth_exec,
                has_function_privilege('service_role', p.oid, 'execute') service_exec,
                (select array_agg(format_type(t, null)) from unnest(p.proargtypes) t) types
           from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
            and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
          order by p.proname`,
      )
    ).rows
    // Enumerated, not hand-listed: well over a hundred functions, most of them callable by signed-in users.
    expect(fns.length).toBeGreaterThan(100)
    expect(fns.filter((f) => f.auth_exec).length).toBeGreaterThan(50)
    const notAllowed = fns.filter((f) => !(f.proname in PUBLIC_RPC_ALLOWLIST))
    expect(notAllowed.filter((f) => f.anon_exec).map((f) => `${f.proname}(${f.args})`)).toEqual([])

    // And each one, called as anon with null arguments, is refused.
    const failures: string[] = []
    for (const f of notAllowed) {
      const c = await pool.connect()
      try {
        await c.query('begin')
        await c.query(`set local role anon`)
        await c.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`)
        const types = (f.types as string[] | null) ?? []
        const args = types.map((t, i) => `${f.variadic && i === types.length - 1 ? 'variadic ' : ''}null::${t}`).join(', ')
        try {
          await c.query(`select public.${f.proname}(${args})`)
          failures.push(`${f.proname}(${f.args}) ran for anon`)
        } catch (e) {
          const msg = (e as Error).message
          const refused = /permission denied for function/.test(msg) || (f.is_trigger && /trigger functions can only be called as triggers/.test(msg))
          if (!refused) failures.push(`${f.proname}(${f.args}): ${msg}`)
        }
      } finally {
        await c.query('rollback').catch(() => {})
        c.release()
      }
    }
    expect(failures).toEqual([])
    console.info(`[L12] ${notAllowed.length} functions in schema public refused an anonymous call; ${Object.keys(PUBLIC_RPC_ALLOWLIST).length} allow-listed`)
  })
})
