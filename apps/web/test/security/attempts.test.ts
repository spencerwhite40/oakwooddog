import { createHmac, randomUUID } from 'node:crypto'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { redirectOf, signInAs } from '../phase6.fixtures'
import { approvedWalker, as, openShift, ownerWithDog, pool, sql } from '../../../../packages/db/test/helpers'

/**
 * S-05 attempts that already fail on the code as it was. Each one is tried the way an attacker would: straight
 * at the database as a Supabase client with the caller's token, and through the app's own routes.
 * Findings that needed a fix have their own tests in adversarial.test.ts, redirects.test.ts,
 * payments-production.test.ts and rate-limits.test.ts. docs/security-review.md lists them all.
 */

const { devTokens, signAppToken } = await import('@/lib/walkerToken')
const { liveData, loadWalk } = await import('@/server/ownerWalks')
const { revealAccessFor } = await import('@/lib/walkServices')
const { setMeetGreetStatus } = await import('@/server/adminActions')
const { saveConfigSection } = await import('@/server/adminPricing')
const { setAccessTestPassed } = await import('@/server/adminCustomers')
const ownerLive = await import('@/app/api/owner/walks/[id]/live/route')
const walkPhotos = await import('@/app/api/walk-photos/[...path]/route')
const R = {
  board: await import('@/app/api/walker/board/route'),
  shift: await import('@/app/api/walker/shifts/[id]/route'),
  access: await import('@/app/api/walker/shifts/[id]/access/route'),
  arrive: await import('@/app/api/walker/shifts/[id]/arrive/route'),
  me: await import('@/app/api/walker/me/route'),
  refresh: await import('@/app/api/walker/session/refresh/route'),
}

type Handler = (req: Request, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>
async function call(h: unknown, o: { token?: string; body?: unknown; id?: string; method?: string; url?: string; params?: Record<string, unknown> } = {}) {
  const headers = new Headers()
  if (o.token) headers.set('authorization', `Bearer ${o.token}`)
  if (o.body !== undefined) headers.set('content-type', 'application/json')
  headers.set('idempotency-key', randomUUID().replace(/-/g, ''))
  const req = new Request(o.url ?? 'http://localhost/api/x', { method: o.method ?? (o.body !== undefined ? 'POST' : 'GET'), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined })
  const res = await (h as Handler)(req, { params: Promise.resolve(o.params ?? { id: o.id ?? '' }) })
  return { status: res.status, text: await res.text() }
}
const tok = (uid: string) => devTokens(uid).accessToken
const one = async (text: string, params: unknown[] = []) => (await sql(text, params)).rows[0]
/** True when the call raised a permission error or answered ok: false. */
async function denied(p: Promise<{ rows: Record<string, unknown>[] }>): Promise<boolean> {
  try {
    const r = await p
    const v = r.rows[0] ? Object.values(r.rows[0])[0] : null
    return Boolean(v && typeof v === 'object' && (v as { ok?: boolean }).ok === false)
  } catch {
    return true
  }
}
const ownerSession = (uid: string) => ({ userId: uid, role: 'owner' as const, status: 'active' as const, email: 'x@example.test', firstName: 'X' })

let A: Awaited<ReturnType<typeof ownerWithDog>>
let B: Awaited<ReturnType<typeof ownerWithDog>>
let w1: string
let w2: string
beforeAll(async () => {
  A = await ownerWithDog('Ann')
  B = await ownerWithDog('Ben')
  w1 = await approvedWalker('Wil')
  w2 = await approvedWalker('Wes')
})

const claimed = async (hh: string, dog: string, walker: string, hoursOut = 12) => {
  const id = await openShift(hh, dog, hoursOut)
  await sql(`update public.shifts set state = 'claimed', walker_id = $2, claimed_at = now() where id = $1`, [id, walker])
  return id
}
/** Moves a walk straight to a state, with triggers off, as a fixture. */
const force = async (id: string, set: string) => {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query('set local session_replication_role = replica')
    await c.query(`update public.shifts set ${set} where id = $1`, [id])
    await c.query('commit')
  } finally {
    c.release()
  }
}

describe('read another household', () => {
  it('shows an owner nothing of another household, in tables, functions, pages or the poll route', async () => {
    const s = await claimed(B.hh, B.dog, w1)
    await force(s, `state = 'arrived', arrived_at = now()`)
    await as(A.owner, async (c) => {
      expect((await c.query(`select id from public.households where id = $1`, [B.hh])).rows).toEqual([])
      expect((await c.query(`select id from public.dogs where household_id = $1`, [B.hh])).rows).toEqual([])
      expect((await c.query(`select id from public.shifts where id = $1`, [s])).rows).toEqual([])
      expect((await c.query(`select id from public.orders where household_id = $1`, [B.hh])).rows).toEqual([])
      expect((await c.query(`select count(*)::int n from public.owner_live_points($1, null)`, [s])).rows[0].n).toBe(0)
    })
    expect(await loadWalk(ownerSession(A.owner) as never, s)).toBeNull()
    expect(await liveData(ownerSession(A.owner) as never, s)).toBeNull()
    signInAs(A.owner)
    expect((await call(ownerLive.GET, { id: s })).status).toBe(404)
  })
})

describe('dog ratings', () => {
  it('hides a walker rating of the owner own dog from that owner', async () => {
    const s = await claimed(A.hh, A.dog, w1)
    await sql(`insert into public.dog_ratings (shift_id, dog_id, walker_id, stars, note) values ($1, $2, $3, 2, 'pulls hard')`, [s, A.dog, w1])
    await as(A.owner, async (c) => {
      expect((await c.query(`select * from public.dog_ratings where dog_id = $1`, [A.dog])).rows).toEqual([])
      expect((await c.query(`select * from public.dog_rating_summary where dog_id = $1`, [A.dog])).rows).toEqual([])
    })
  })
})

describe('walker location before arrival', () => {
  it('stores no point before arrival and shows the owner none, even from the table', async () => {
    const s = await claimed(A.hh, A.dog, w1)
    const pts = JSON.stringify([{ lat: 39.7, lng: -84.17, recordedAt: new Date().toISOString() }])
    await as(w1, (c) => c.query(`select public.post_location_points($1, $2::jsonb)`, [s, pts])).catch(() => null)
    expect((await one(`select count(*)::int n from public.location_points where shift_id = $1`, [s])).n).toBe(0)
    // A point that somehow got in before arrival stays hidden from the owner.
    await sql(`insert into public.location_points (shift_id, lat, lng, recorded_at) values ($1, 39.7, -84.17, now())`, [s])
    await as(A.owner, async (c) => {
      expect((await c.query(`select id from public.location_points where shift_id = $1`, [s])).rows).toEqual([])
      expect((await c.query(`select count(*)::int n from public.owner_live_points($1, null)`, [s])).rows[0].n).toBe(0)
    })
    const live = await liveData(ownerSession(A.owner) as never, s)
    expect(live?.points ?? []).toEqual([])
    expect(live?.latest ?? null).toBeNull()
  })
})

describe('home access outside its window', () => {
  it('refuses before a claim, to another walker, and a day after the walk', async () => {
    const open = await openShift(A.hh, A.dog, 12)
    expect(await denied(as(w1, (c) => c.query(`select public.reveal_access($1) r`, [open])))).toBe(true)
    const mine = await claimed(A.hh, A.dog, w1)
    expect(await denied(as(w2, (c) => c.query(`select public.reveal_access($1) r`, [mine])))).toBe(true)
    const old = await claimed(A.hh, A.dog, w1)
    await force(old, `state = 'complete', completed_at = now() - interval '25 hours'`)
    expect(await denied(as(w1, (c) => c.query(`select public.reveal_access($1) r`, [old])))).toBe(true)
    expect((await call(R.access.POST, { token: tok(w1), id: old, body: {} })).status).toBeGreaterThanOrEqual(400)
    expect((await call(R.access.POST, { token: tok(w2), id: mine, body: {} })).status).toBeGreaterThanOrEqual(400)
    expect(await revealAccessFor(w2, mine, null)).toMatchObject({ ok: false })
    expect(await revealAccessFor(w1, old, null)).toMatchObject({ ok: false })
  })
})

describe('address from the board', () => {
  it('gives no street, coordinates or unit on the board, in SQL or in the app route', async () => {
    const s = await openShift(B.hh, B.dog, 30)
    const rows = await as(w1, async (c) => (await c.query(`select * from public.board_shifts() where id = $1`, [s])).rows)
    expect(rows).toHaveLength(1)
    const keys = Object.keys(rows[0]!)
    for (const k of ['address1', 'address2', 'lat', 'lng', 'zip', 'household_id']) expect(keys).not.toContain(k)
    expect(JSON.stringify(rows)).not.toMatch(/Oak Ave/)
    const board = await call(R.board.GET, { token: tok(w1), url: 'http://localhost/api/walker/board' })
    expect(board.status).toBe(200)
    expect(board.text).not.toMatch(/Oak Ave|address1/)
  })
})

describe('one walker token on another walker shift', () => {
  it('shows nothing and allows no step on a walk the token holder does not hold', async () => {
    const s = await claimed(B.hh, B.dog, w2)
    const detail = await call(R.shift.GET, { token: tok(w1), id: s })
    expect(detail.status).toBeGreaterThanOrEqual(400)
    expect(detail.text).not.toMatch(/Oak Ave/)
    expect((await call(R.arrive.POST, { token: tok(w1), id: s, body: { lat: 39.7, lng: -84.17 } })).status).toBeGreaterThanOrEqual(400)
    expect((await one(`select state from public.shifts where id = $1`, [s])).state).toBe('claimed')
  })
})

describe('reused or forged opcw1 tokens', () => {
  it('refuses a token whose user was swapped, one signed with another secret, an expired one, the wrong type and a bad prefix', async () => {
    const good = tok(w1)
    const [prefix, body, sig] = good.split('.')
    const swapped = JSON.parse(Buffer.from(body!, 'base64url').toString('utf8'))
    swapped.sub = w2
    const swappedBody = Buffer.from(JSON.stringify(swapped)).toString('base64url')
    const otherSecret = createHmac('sha256', 'a-guessed-secret').update(`walker-app:${body}`).digest('base64url')
    const tries = [
      `${prefix}.${swappedBody}.${sig}`,
      `${prefix}.${body}.${otherSecret}`,
      signAppToken(w1, 'access', Date.now() - 8 * 24 * 3600_000),
      signAppToken(w1, 'refresh'),
      `opcw2.${body}.${sig}`,
      `${prefix}.${body}`,
    ]
    for (const t of tries) expect((await call(R.me.GET, { token: t })).status, t.slice(0, 12)).toBe(401)
    // An access token is not a refresh token.
    expect((await call(R.refresh.POST, { body: { refreshToken: good } })).status).toBeGreaterThanOrEqual(400)
  })

  it('stops working once the account is deleted or is no longer a walker', async () => {
    const w = await approvedWalker('Gone')
    const t = tok(w)
    expect((await call(R.me.GET, { token: t })).status).toBe(200)
    await sql(`update public.profiles set deleted_at = now() where id = $1`, [w])
    expect((await call(R.me.GET, { token: t })).status).toBe(401)
  })
})

describe('admin actions as an owner or walker', () => {
  it('refuses every admin function and server action', async () => {
    const s = await openShift(A.hh, A.dog, 40)
    for (const who of [A.owner, w1]) {
      expect(await denied(as(who, (c) => c.query(`select public.admin_grant_credit($1, 5000, 'goodwill', 'free', 'CONFIRM') r`, [A.hh])))).toBe(true)
      expect(await denied(as(who, (c) => c.query(`select public.admin_override_pay($1, 99999, 'more') r`, [s])))).toBe(true)
      expect(await denied(as(who, (c) => c.query(`select public.admin_boost_pay($1, 9999, 'more') r`, [s])))).toBe(true)
      expect(await denied(as(who, (c) => c.query(`select public.admin_approve_walker($1, 'me') r`, [who])))).toBe(true)
      expect(await denied(as(who, (c) => c.query(`select public.admin_set_admin_role($1, 'owner', 'me') r`, [who])))).toBe(true)
      await as(who, (c) => c.query(`update public.profiles set role = 'admin', admin_role = 'owner' where id = $1`, [who])).catch(() => null)
    }
    expect((await one(`select count(*)::int n from public.credit_ledger where household_id = $1`, [A.hh])).n).toBe(0)
    expect((await one(`select count(*)::int n from public.profiles where id in ($1, $2) and (role = 'admin' or admin_role is not null)`, [A.owner, w1])).n).toBe(0)
    signInAs(A.owner)
    expect(await redirectOf(saveConfigSection('pricing', { walk30: '1' }))).toBe('/app')
    expect(await redirectOf(setAccessTestPassed(A.hh, true))).toBe('/app')
    signInAs(w1)
    expect(await redirectOf(saveConfigSection('pricing', { walk30: '1' }))).toBe('/walker')
    expect(await redirectOf(setMeetGreetStatus(randomUUID(), 'contacted'))).toBe('/walker')
  })
})

describe('path traversal on walk photos', () => {
  it('answers 404 for every path that is not a walk photo, before reading any file', async () => {
    signInAs(A.owner)
    const tries = [
      ['..', '..', '..', 'etc', 'passwd'],
      ['%2e%2e', '%2e%2e', 'etc', 'passwd'],
      [randomUUID(), '..', '..', 'package.json'],
      [randomUUID(), 'halfway.jpg', '..', '..', 'x.jpg'],
      ['..%2f..%2fetc%2fpasswd'],
      [`${randomUUID()}\\..\\..\\x.jpg`],
      ['/etc/passwd'],
    ]
    for (const path of tries) expect((await call(walkPhotos.GET, { params: { path } })).status, path.join('/')).toBe(404)
  })
})

describe('cron routes without CRON_SECRET', () => {
  const modules = import.meta.glob('../../src/app/api/cron/*/route.ts')
  const routes = Object.keys(modules)
  const saved = process.env.CRON_SECRET
  afterEach(async () => {
    if (saved === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = saved
    ;(await import('@/lib/env')).resetEnv()
  })

  it('refuses every job with no header, a wrong one, and when no secret is set at all', async () => {
    expect(routes.length).toBeGreaterThanOrEqual(10)
    const { resetEnv } = await import('@/lib/env')
    for (const secret of ['cron-secret-for-tests', undefined]) {
      if (secret) process.env.CRON_SECRET = secret
      else delete process.env.CRON_SECRET
      resetEnv()
      for (const r of routes) {
        const mod = (await modules[r]!()) as Record<string, unknown>
        for (const method of ['GET', 'POST'].filter((m) => typeof mod[m] === 'function')) {
          for (const auth of [null, 'Bearer wrong', 'cron-secret-for-tests', 'Bearer ']) {
            const headers = new Headers()
            if (auth) headers.set('authorization', auth)
            const res = await (mod[method] as (r: Request) => Promise<Response>)(new Request(`http://localhost/api/cron/${r}`, { method, headers }))
            expect(res.status, `${method} ${r} ${auth}`).toBe(401)
          }
        }
      }
    }
  })
})
