import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { approvedWalker, createUser, HOME, openShift, ownerWithDog, sql } from '../../../packages/db/test/helpers'

// Walker phone app API (Phase 4). The routes are called the way the app calls them: a bearer token, JSON
// bodies and idempotency keys from the offline queue. Everything runs against a real database copy.

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.9.9.9' }),
}))
vi.mock('next/navigation', () => ({ redirect: () => {} }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'
const TEST_KEY = Buffer.alloc(32, 7).toString('base64')
process.env.ACCESS_KEY = TEST_KEY
process.env.ACCESS_KEY_ID = 'k1'
const UPLOADS = mkdtempSync(join(tmpdir(), 'opc-walk-photos-'))
process.env.LOCAL_UPLOAD_DIR = UPLOADS

const { resetEnv } = await import('@/lib/env')
const { clearConfigCache } = await import('@/lib/config')
const { devTokens, signAppToken, verifyAppToken, appAuthMode } = await import('@/lib/walkerToken')
const { encrypt, keyringFromEnv } = await import('@opc/core/crypto')
const { fakePushOutbox, pushToUser, ExpoPush } = await import('@/lib/push')
const { routesForShift } = await import('@/lib/walkServices')
const { getConfig } = await import('@/lib/config')

const R = {
  session: await import('@/app/api/walker/session/route'),
  me: await import('@/app/api/walker/me/route'),
  today: await import('@/app/api/walker/today/route'),
  board: await import('@/app/api/walker/board/route'),
  favorite: await import('@/app/api/walker/board/[id]/favorite/route'),
  shifts: await import('@/app/api/walker/shifts/route'),
  shift: await import('@/app/api/walker/shifts/[id]/route'),
  claim: await import('@/app/api/walker/shifts/[id]/claim/route'),
  release: await import('@/app/api/walker/shifts/[id]/release/route'),
  routes: await import('@/app/api/walker/shifts/[id]/routes/route'),
  routeChoice: await import('@/app/api/walker/shifts/[id]/route-choice/route'),
  access: await import('@/app/api/walker/shifts/[id]/access/route'),
  arrive: await import('@/app/api/walker/shifts/[id]/arrive/route'),
  start: await import('@/app/api/walker/shifts/[id]/start/route'),
  points: await import('@/app/api/walker/shifts/[id]/points/route'),
  photos: await import('@/app/api/walker/shifts/[id]/photos/route'),
  halfway: await import('@/app/api/walker/shifts/[id]/halfway/route'),
  ret: await import('@/app/api/walker/shifts/[id]/return/route'),
  dropoff: await import('@/app/api/walker/shifts/[id]/dropoff/route'),
  noShow: await import('@/app/api/walker/shifts/[id]/owner-no-show/route'),
  simulate: await import('@/app/api/walker/shifts/[id]/simulate-arrival/route'),
  earnings: await import('@/app/api/walker/earnings/route'),
  payDetail: await import('@/app/api/walker/earnings/[id]/route'),
  push: await import('@/app/api/walker/push-token/route'),
}

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>
type Opts = { token?: string | null; body?: unknown; raw?: Uint8Array; key?: string; id?: string; query?: string; method?: string }

async function call(h: unknown, o: Opts = {}) {
  const headers = new Headers()
  if (o.token) headers.set('authorization', `Bearer ${o.token}`)
  if (o.key) headers.set('idempotency-key', o.key)
  let body: BodyInit | undefined
  if (o.raw) {
    body = new Blob([new Uint8Array(o.raw)])
    headers.set('content-type', 'image/jpeg')
  } else if (o.body !== undefined) {
    body = JSON.stringify(o.body)
    headers.set('content-type', 'application/json')
  }
  const req = new Request(`http://localhost/api/walker/x${o.query ?? ''}`, { method: o.method ?? (body ? 'POST' : 'GET'), headers, body })
  const res = await (h as Handler)(req, { params: Promise.resolve({ id: o.id ?? '' }) })
  return { status: res.status, json: (await res.json()) as { ok: boolean; code?: string; message?: string; data?: any } }
}
const tok = (uid: string) => devTokens(uid).accessToken
const key = () => randomUUID().replace(/-/g, '')
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])

let home: Awaited<ReturnType<typeof ownerWithDog>>
beforeAll(async () => {
  home = await ownerWithDog('AppOwner')
  const ring = keyringFromEnv({ ACCESS_KEY: TEST_KEY, ACCESS_KEY_ID: 'k1' })
  await sql(
    `insert into public.home_access (household_id, method, lockbox_code_enc, parking_notes) values ($1, 'lockbox', $2, 'Driveway')
     on conflict (household_id) do update set method = 'lockbox', lockbox_code_enc = excluded.lockbox_code_enc`,
    [home.hh, encrypt('48213', ring)],
  )
})
afterAll(() => {
  resetEnv()
})

/** A claimed walk for a fresh walker. */
async function claimed(first = 'Claimer', hoursOut = 48) {
  const w = await approvedWalker(first)
  const s = await openShift(home.hh, home.dog, hoursOut)
  const r = await call(R.claim.POST, { token: tok(w), id: s, body: {} })
  expect(r.json.ok).toBe(true)
  return { w, s, t: tok(w) }
}
/** A claimed walk moved to start time, arrived at the home. */
async function arrived(first = 'Arriver') {
  const c = await claimed(first)
  await sql(`update public.shifts set scheduled_start = now() where id = $1`, [c.s])
  const a = await call(R.arrive.POST, { token: c.t, id: c.s, key: key(), body: { manual: false, lat: HOME.lat, lng: HOME.lng } })
  expect(a.json.ok).toBe(true)
  return c
}

describe('bearer tokens (WP-4.1)', () => {
  it('signs in a walker with the dev token and reads the checklist', async () => {
    const w = await approvedWalker('Tokie')
    const email = (await sql(`select email from auth.users where id = $1`, [w])).rows[0].email
    const s = await call(R.session.POST, { body: { email, password: 'anything' } })
    expect(s.status).toBe(200)
    expect(s.json.data.accessToken).toMatch(/^opcw1\./)
    expect(s.json.data.session.userId).toBe(w)
    const me = await call(R.me.GET, { token: s.json.data.accessToken })
    expect(me.json.data.checklist.complete).toBe(true)
    expect(me.json.data.boardLocked).toBe(false)
  })

  it('refuses no token, a forged token, a refresh token used as access, and owners', async () => {
    const w = await approvedWalker('Forge')
    expect((await call(R.me.GET, {})).status).toBe(401)
    const good = tok(w)
    const forged = good.slice(0, -3) + (good.endsWith('aaa') ? 'bbb' : 'aaa')
    expect((await call(R.me.GET, { token: forged })).status).toBe(401)
    expect((await call(R.me.GET, { token: signAppToken(w, 'refresh') })).status).toBe(401)
    expect((await call(R.me.GET, { token: signAppToken(w, 'access', Date.now() - 8 * 24 * 3600_000) })).status).toBe(401)
    const owner = await createUser('owner', 'NotAWalker')
    expect((await call(R.me.GET, { token: tok(owner) })).status).toBe(401)
    const email = (await sql(`select email from auth.users where id = $1`, [owner])).rows[0].email
    const s = await call(R.session.POST, { body: { email, password: 'x' } })
    expect(s.status).toBe(403)
  })

  it('refreshes a session', async () => {
    const w = await approvedWalker('Fresh')
    const r = await call((await import('@/app/api/walker/session/refresh/route')).POST, { body: { refreshToken: devTokens(w).refreshToken } })
    expect(r.json.ok).toBe(true)
    expect(verifyAppToken(r.json.data.accessToken, 'access')).toBe(w)
  })

  it('accepts no dev token in production, and sign-in needs real Supabase auth there', async () => {
    const w = await approvedWalker('Prod')
    const t = tok(w)
    const saved = { APP_ENV: process.env.APP_ENV, DEV_AUTH: process.env.DEV_AUTH }
    try {
      process.env.APP_ENV = 'production'
      process.env.DEV_AUTH = '0'
      resetEnv()
      expect(appAuthMode()).toBe('none')
      expect(verifyAppToken(t, 'access')).toBeNull()
      expect((await call(R.me.GET, { token: t })).status).toBe(401)
      const s = await call(R.session.POST, { body: { email: 'a@example.test', password: 'x' } })
      expect(s.status).toBe(503)
      expect(s.json.code).toBe('NOT_CONFIGURED')
    } finally {
      process.env.APP_ENV = saved.APP_ENV
      process.env.DEV_AUTH = saved.DEV_AUTH
      resetEnv()
    }
  })

  it('validates bodies with field errors', async () => {
    const r = await call(R.session.POST, { body: { email: 'not an email', password: '' } })
    expect(r.status).toBe(422)
    expect(Object.keys(r.json.data.errors)).toEqual(expect.arrayContaining(['email', 'password']))
  })
})

describe('board and claim (W-03, P-12, P-30)', () => {
  it('locks the board until onboarding is done', async () => {
    const w = await approvedWalker('Unsigned')
    await sql(`update public.walker_profiles set agreement_version = null, agreement_signed_at = null where user_id = $1`, [w])
    const b = await call(R.board.GET, { token: tok(w) })
    expect(b.status).toBe(403)
    const me = await call(R.me.GET, { token: tok(w) })
    const item = me.json.data.checklist.items.find((i: { key: string }) => i.key === 'agreement')
    expect(item.done).toBe(false)
    expect(item.webPath).toMatch(/^\//)
  })

  it('lists open walks with no address, and stars favourites', async () => {
    const w = await approvedWalker('Browser')
    const s = await openShift(home.hh, home.dog, 50)
    const b = await call(R.board.GET, { token: tok(w), query: '?sort=pay' })
    const card = b.json.data.find((x: { id: string }) => x.id === s)
    expect(card).toBeTruthy()
    expect(JSON.stringify(card)).not.toContain('Oak Ave')
    expect((await call(R.favorite.POST, { token: tok(w), id: s, body: { on: true } })).json.ok).toBe(true)
    const fav = await call(R.board.GET, { token: tok(w), query: '?favorites=1' })
    expect(fav.json.data.map((x: { id: string }) => x.id)).toEqual([s])
  })

  it('one of two walkers wins a claim race; the other gets the next best walks', async () => {
    const a = await approvedWalker('RaceA')
    const b = await approvedWalker('RaceB')
    const s = await openShift(home.hh, home.dog, 60)
    const other = await openShift(home.hh, home.dog, 62)
    const [ra, rb] = await Promise.all([call(R.claim.POST, { token: tok(a), id: s, body: {} }), call(R.claim.POST, { token: tok(b), id: s, body: {} })])
    const wins = [ra, rb].filter((r) => r.json.ok)
    const lost = [ra, rb].find((r) => !r.json.ok)!
    expect(wins).toHaveLength(1)
    expect(wins[0]!.json.data.lockedPayCents).toBe(1167)
    expect(lost.status).toBe(409)
    expect(lost.json.code).toBe('ALREADY_CLAIMED')
    expect(lost.json.data.nextBest.map((x: { id: string }) => x.id)).toContain(other)
    expect(lost.json.data.nextBest.map((x: { id: string }) => x.id)).not.toContain(s)
  })

  it('shows the claimed walk in My shifts and Today, with the address', async () => {
    const c = await claimed('Lister')
    const list = await call(R.shifts.GET, { token: c.t, query: '?tab=upcoming' })
    expect(list.json.data.map((x: { id: string }) => x.id)).toContain(c.s)
    const d = await call(R.shift.GET, { token: c.t, id: c.s })
    expect(d.json.data.kind).toBe('mine')
    expect(d.json.data.address.line).toContain('1 Oak Ave')
    expect(d.json.data.release.penalized).toBe(false)
    const today = await call(R.today.GET, { token: c.t })
    expect(today.json.ok).toBe(true)
  })

  it('releases with a reason', async () => {
    const c = await claimed('Releaser')
    const r = await call(R.release.POST, { token: c.t, id: c.s, key: key(), body: { reason: 'sick' } })
    expect(r.json.ok).toBe(true)
    expect((await sql(`select state from public.shifts where id = $1`, [c.s])).rows[0].state).toBe('open')
  })
})

describe('home access (WP-4.3)', () => {
  it('reveals the code to the claiming walker, logs the field names and never the value', async () => {
    const c = await claimed('Revealer')
    const logs: string[] = []
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.join(' '))))
    const r = await call(R.access.POST, { token: c.t, id: c.s, body: {} })
    spies.forEach((s) => s.mockRestore())
    expect(r.json.data.method).toBe('lockbox')
    expect(r.json.data.values.lockboxCode).toBe('48213')
    expect(r.json.data.notes.parking).toBe('Driveway')
    const rows = (await sql(`select to_jsonb(r) j from public.access_reveals r where shift_id = $1`, [c.s])).rows
    expect(rows).toHaveLength(1)
    expect(rows[0].j.fields).toEqual(['lockboxCode'])
    expect(JSON.stringify(rows)).not.toContain('48213')
    expect(logs.join('\n')).not.toContain('48213')
  })

  it('refuses another walker, and closes a day after the walk', async () => {
    const c = await claimed('Window')
    const other = await approvedWalker('Snoop')
    expect((await call(R.access.POST, { token: tok(other), id: c.s, body: {} })).status).toBe(403)
    await sql(`update public.shifts set state = 'complete', completed_at = now() - interval '25 hours' where id = $1`, [c.s])
    const late = await call(R.access.POST, { token: c.t, id: c.s, body: {} })
    expect(late.status).toBe(409)
    expect(late.json.code).toBe('ACCESS_WINDOW_CLOSED')
    await sql(`update public.shifts set completed_at = now() - interval '2 hours' where id = $1`, [c.s])
    expect((await call(R.access.POST, { token: c.t, id: c.s, body: {} })).json.ok).toBe(true)
  })
})

describe('routes (WP-4.4)', () => {
  it('builds three loops once per household and reuses the cache', async () => {
    const c = await claimed('Router')
    const first = await call(R.routes.GET, { token: c.t, id: c.s })
    expect(first.json.data.routes).toHaveLength(3)
    const cfg = await getConfig()
    for (const r of first.json.data.routes) {
      expect(r.distanceM).toBeGreaterThanOrEqual(cfg.routes.minMeters)
      expect(r.distanceM).toBeLessThanOrEqual(cfg.routes.maxMeters)
    }
    const calls: number[] = []
    const counting = async () => {
      calls.push(1)
      return null
    }
    const again = await routesForShift(c.w, c.s, cfg, counting)
    expect(again.ok && again.data.cached).toBe(true)
    expect(calls).toHaveLength(0)
    expect(again.ok && again.data.routes.map((r) => r.id)).toEqual(first.json.data.routes.map((r: { id: string }) => r.id))
  })

  it('refuses a walker who does not hold the walk', async () => {
    const s = await openShift(home.hh, home.dog, 70)
    const w = await approvedWalker('Peek')
    expect((await call(R.routes.GET, { token: tok(w), id: s })).status).toBe(403)
  })
})

describe('the walk (WP-4.5 to WP-4.8)', () => {
  it('runs arrival to drop-off; retries are safe and the fields are required', async () => {
    const c = await claimed('Walker')
    // Before arrival, location is not taken: the server refuses and nothing is stored.
    const early = await call(R.points.POST, {
      token: c.t,
      id: c.s,
      key: key(),
      body: { points: [{ lat: HOME.lat, lng: HOME.lng, accuracy_m: 5, recorded_at: new Date().toISOString() }] },
    })
    expect(early.status).toBe(409)
    await sql(`update public.shifts set scheduled_start = now() where id = $1`, [c.s])

    // Arrival too far from the home is refused unless manual.
    const far = await call(R.arrive.POST, { token: c.t, id: c.s, key: key(), body: { manual: false, lat: HOME.lat + 0.01, lng: HOME.lng } })
    expect(far.json.code).toBe('TOO_FAR_FROM_HOME')
    const arriveKey = key()
    const a1 = await call(R.arrive.POST, { token: c.t, id: c.s, key: arriveKey, body: { manual: false, lat: HOME.lat, lng: HOME.lng } })
    expect(a1.json.ok).toBe(true)
    // The same queued step sent again (its answer was lost) gets the same answer, and runs once.
    const a2 = await call(R.arrive.POST, { token: c.t, id: c.s, key: arriveKey, body: { manual: false, lat: HOME.lat, lng: HOME.lng } })
    expect(a2.json).toEqual(a1.json)
    expect((await sql(`select count(*)::int n from public.shift_events where shift_id = $1 and event = 'arrived'`, [c.s])).rows[0].n).toBe(1)

    // Points from before arrival are dropped.
    const pts = await call(R.points.POST, {
      token: c.t,
      id: c.s,
      key: key(),
      body: {
        points: [
          { lat: HOME.lat, lng: HOME.lng, accuracy_m: 5, recorded_at: new Date(Date.now() - 600_000).toISOString() },
          { lat: HOME.lat, lng: HOME.lng, accuracy_m: 5, recorded_at: new Date(Date.now() + 1000).toISOString() },
        ],
      },
    })
    expect(pts.json.data).toEqual({ stored: 1, discarded: 1 })

    // A route first.
    const noRoute = await call(R.start.POST, { token: c.t, id: c.s, key: key(), body: { manual: false } })
    expect(noRoute.json.code).toBe('ROUTE_REQUIRED')
    expect((await call(R.routeChoice.POST, { token: c.t, id: c.s, key: key(), body: { own: true } })).json.ok).toBe(true)
    expect((await call(R.start.POST, { token: c.t, id: c.s, key: key(), body: { manual: false } })).json.ok).toBe(true)
    expect((await call(R.routeChoice.POST, { token: c.t, id: c.s, key: key(), body: { own: true } })).json.code).toBe('ILLEGAL_TRANSITION')

    // Halfway: photo and note both required.
    const blank = await call(R.halfway.POST, { token: c.t, id: c.s, key: key(), body: { photoPath: '', note: '' } })
    expect(blank.status).toBe(422)
    expect(Object.keys(blank.json.data.errors).sort()).toEqual(['note', 'photoPath'])
    const wrong = await call(R.halfway.POST, { token: c.t, id: c.s, key: key(), body: { photoPath: `${randomUUID()}/x.jpg`, note: 'Hi' } })
    expect(wrong.json.code).toBe('INVALID_INPUT')
    const photoKey = key()
    const up = await call(R.photos.POST, { token: c.t, id: c.s, key: photoKey, raw: JPEG })
    expect(up.status).toBe(201)
    expect(up.json.data.path.startsWith(`${c.s}/`)).toBe(true)
    const up2 = await call(R.photos.POST, { token: c.t, id: c.s, key: photoKey, raw: JPEG })
    expect(up2.json.data.path).toBe(up.json.data.path)
    expect(readdirSync(join(UPLOADS, 'walk-photos', c.s))).toHaveLength(1)
    const notImage = await call(R.photos.POST, { token: c.t, id: c.s, key: key(), raw: new TextEncoder().encode('hello there') })
    expect(notImage.json.code).toBe('INVALID_INPUT')
    expect((await call(R.halfway.POST, { token: c.t, id: c.s, key: key(), body: { photoPath: up.json.data.path, note: 'Biscuit is happy.' } })).json.ok).toBe(true)

    expect((await call(R.ret.POST, { token: c.t, id: c.s, key: key(), body: {} })).json.ok).toBe(true)

    // Wrap-up: every dog rated with stars and a note.
    const noNote = await call(R.dropoff.POST, {
      token: c.t,
      id: c.s,
      key: key(),
      body: { photoPath: up.json.data.path, note: 'Home safe.', ratings: [{ dogId: home.dog, stars: 5, tags: [], note: '' }] },
    })
    expect(noNote.status).toBe(422)
    expect(Object.keys(noNote.json.data.errors)).toEqual(['ratings.0.note'])
    const dropKey = key()
    const body = { photoPath: up.json.data.path, note: 'Home safe.', ratings: [{ dogId: home.dog, stars: 5, tags: ['calm'], note: 'Sweet dog.' }] }
    const done = await call(R.dropoff.POST, { token: c.t, id: c.s, key: dropKey, body })
    expect(done.json.ok).toBe(true)
    expect(done.json.data.payCents).toBe(1167)
    const again = await call(R.dropoff.POST, { token: c.t, id: c.s, key: dropKey, body })
    expect(again.json).toEqual(done.json)
    const lines = (await sql(`select pay_cents from public.payout_lines where shift_id = $1`, [c.s])).rows
    expect(lines).toEqual([{ pay_cents: 1167 }])

    // Earnings match the payout lines.
    const e = await call(R.earnings.GET, { token: c.t })
    const sum = (await sql(`select coalesce(sum(pay_cents), 0)::int n from public.payout_lines where walker_id = $1`, [c.w])).rows[0].n
    expect(e.json.data.grossCents).toBe(sum)
    expect(e.json.data.lines.map((l: { shiftId: string }) => l.shiftId)).toContain(c.s)
    const pd = await call(R.payDetail.GET, { token: c.t, id: c.s })
    expect(pd.json.ok).toBe(true)
  })

  it('refuses a key reused for another step', async () => {
    const c = await arrived('Reuser')
    const k = key()
    await call(R.routeChoice.POST, { token: c.t, id: c.s, key: k, body: { own: true } })
    const r = await call(R.start.POST, { token: c.t, id: c.s, key: k, body: { manual: false } })
    expect(r.json.code).toBe('INVALID_INPUT')
    expect((await call(R.start.POST, { token: c.t, id: c.s, key: 'bad key!', body: { manual: false } })).status).toBe(422)
  })
})

describe('owner not at the door (P-15)', () => {
  it('waits fifteen minutes, then cancels as an owner no-show and pays the walker the bonus once', async () => {
    const c = await arrived('Waiter')
    const d = await call(R.shift.GET, { token: c.t, id: c.s })
    expect(d.json.data.ownerNoShow.bonusCents).toBe(500)
    expect(d.json.data.ownerNoShow.feePct).toBe(100)
    expect(JSON.stringify(d.json.data)).not.toContain('2800')
    const soon = await call(R.noShow.POST, { token: c.t, id: c.s, body: { confirm: true } })
    expect(soon.json.code).toBe('TOO_SOON')
    await sql(`update public.shifts set arrived_at = now() - interval '16 minutes' where id = $1`, [c.s])
    const other = await approvedWalker('Stranger')
    expect((await call(R.noShow.POST, { token: tok(other), id: c.s, body: { confirm: true } })).status).toBe(403)
    const r = await call(R.noShow.POST, { token: c.t, id: c.s, body: { confirm: true } })
    expect(r.json.data.bonusCents).toBe(500)
    const s = (await sql(`select state, cancelled_by, cancel_reason from public.shifts where id = $1`, [c.s])).rows[0]
    expect(s.state).toBe('cancelled')
    expect(s.cancel_reason).toBe('owner_no_show')
    const again = await call(R.noShow.POST, { token: c.t, id: c.s, body: { confirm: true } })
    expect(again.json.ok).toBe(false)
    const lines = (await sql(`select kind, pay_cents from public.payout_lines where shift_id = $1`, [c.s])).rows
    expect(lines).toEqual([{ kind: 'cancellation_pay', pay_cents: 500 }])
    const out = (await sql(`select kind from public.notification_outbox where (data ->> 'shift_id') = $1 and kind = 'owner_no_show'`, [c.s])).rows
    expect(out).toHaveLength(1)
  })
})

describe('demo mode (W-17)', () => {
  it('has no Simulate arrival for real accounts', async () => {
    const c = await claimed('RealOne')
    const r = await call(R.simulate.POST, { token: c.t, id: c.s, body: {} })
    expect(r.status).toBe(404)
    expect((await sql(`select state from public.shifts where id = $1`, [c.s])).rows[0].state).toBe('claimed')
  })

  it('lets the demo walker finish a demo walk with no pay line and no message to real people', async () => {
    const demoHome = await ownerWithDog('DemoOwner')
    await sql(`update public.profiles set demo = true where id = $1`, [demoHome.owner])
    const w = await approvedWalker('DemoWalker')
    await sql(`update public.walker_profiles set demo = true where user_id = $1`, [w])
    const t = tok(w)
    const s = await openShift(demoHome.hh, demoHome.dog, 48)
    expect((await call(R.claim.POST, { token: t, id: s, body: {} })).json.ok).toBe(true)
    const me = await call(R.me.GET, { token: t })
    expect(me.json.data.demo).toBe(true)
    expect((await call(R.simulate.POST, { token: t, id: s, body: {} })).json.ok).toBe(true)
    expect((await sql(`select manual_arrival from public.shifts where id = $1`, [s])).rows[0].manual_arrival).toBe(true)
    // A real owner's walk is out of reach of Simulate arrival even for the demo walker.
    const real = await openShift(home.hh, home.dog, 80)
    expect((await call(R.claim.POST, { token: t, id: real, body: {} })).json.ok).toBe(true)
    expect((await call(R.simulate.POST, { token: t, id: real, body: {} })).json.ok).toBe(false)

    await call(R.routeChoice.POST, { token: t, id: s, key: key(), body: { own: true } })
    await call(R.start.POST, { token: t, id: s, key: key(), body: { manual: true } })
    const up = await call(R.photos.POST, { token: t, id: s, key: key(), raw: JPEG })
    await call(R.halfway.POST, { token: t, id: s, key: key(), body: { photoPath: up.json.data.path, note: 'Demo halfway.' } })
    await call(R.ret.POST, { token: t, id: s, key: key(), body: {} })
    const done = await call(R.dropoff.POST, {
      token: t,
      id: s,
      key: key(),
      body: { photoPath: up.json.data.path, note: 'Demo done.', ratings: [{ dogId: demoHome.dog, stars: 4, tags: [], note: 'Good.' }] },
    })
    expect(done.json.ok).toBe(true)
    expect((await sql(`select state from public.shifts where id = $1`, [s])).rows[0].state).toBe('complete')
    expect((await sql(`select count(*)::int n from public.payout_lines where shift_id = $1`, [s])).rows[0].n).toBe(0)
    const sentToReal = (await sql(`select count(*)::int n from public.notification_outbox o join public.profiles p on p.id = o.user_id where (o.data ->> 'shift_id') = $1 and not p.demo`, [s])).rows[0].n
    expect(sentToReal).toBe(0)
  })
})

describe('push (WP-4.2)', () => {
  it('registers a token and sends through the fake with no Expo account', async () => {
    const w = await approvedWalker('Pushy')
    const token = `ExponentPushToken[${randomUUID()}]`
    expect((await call(R.push.POST, { token: tok(w), body: { token, platform: 'ios' } })).json.ok).toBe(true)
    const before = fakePushOutbox.length
    const r = await pushToUser(w, { title: 'New walk near you', body: 'A 30 minute walk on Oak Ave.' })
    expect(r.sent).toBe(1)
    expect(fakePushOutbox.slice(before)).toEqual([expect.objectContaining({ to: token, title: 'New walk near you' })])
  })

  it('drops a token Expo says is no longer registered', async () => {
    const w = await approvedWalker('Gone')
    const token = `ExponentPushToken[${randomUUID()}]`
    await call(R.push.POST, { token: tok(w), body: { token, platform: 'android' } })
    const fetcher = (async () => Response.json({ data: [{ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] })) as unknown as typeof fetch
    const r = await pushToUser(w, { title: 't', body: 'b' }, new ExpoPush('test-token', fetcher))
    expect(r).toEqual({ sent: 0, removed: 1 })
    expect((await sql(`select count(*)::int n from public.push_tokens where token = $1`, [token])).rows[0].n).toBe(0)
  })
})

clearConfigCache()
