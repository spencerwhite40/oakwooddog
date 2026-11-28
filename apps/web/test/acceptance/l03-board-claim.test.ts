import { describe, expect, it } from 'vitest'
import { HOME, call, newWalker, one, q, readyOwner, shiftAt, tok, walkJson } from './fixtures'
import { pool } from '../../../../packages/db/test/helpers'

// L3 Board and claim: the one-off walk is on the board with no address, one walker of 21 claims it on 21
// separate database connections at once, the other 20 get ALREADY_CLAIMED, and the walk leaves every board.
// Every field of the board JSON (the app's API route, the web loader and the SQL function) is checked.

const boardRoute = await import('@/app/api/walker/board/route')
const { loadBoard } = await import('@/lib/walkerBoard')
const { getConfig } = await import('@/lib/config')
const { withUser } = await import('@/lib/db')

// The only fields a board row may carry. None of them can hold an address or a contact detail.
const BOARD_FIELDS = new Set([
  'id',
  'serviceCode',
  'serviceName',
  'start',
  'durationMin',
  'walkerMinutes',
  'dogCount',
  'dogSizes',
  'maxSizeClass',
  'area',
  'distanceMiles',
  'payCents',
  'rateCentsPerHr',
  'firstRateCentsPerHr',
  'rising',
  'favorite',
  'ratingAvg',
  'ratingCount',
  'recentNotes',
  'biteHistory',
  'reactiveTo',
  'version',
])
const FORBIDDEN_KEY = /address|street|zip|postal|lat|lng|lon|geo|lockbox|door|gate|garage|code|key|phone|email|owner|household|access|notes?_?enc|secret/i

function expectNoAddress(rows: Record<string, unknown>[], secrets: string[]) {
  for (const row of rows) {
    for (const k of Object.keys(row)) expect(BOARD_FIELDS, `unexpected board field ${k}`).toContain(k)
    for (const { key, value, path } of walkJson(row)) {
      if (!BOARD_FIELDS.has(key) && !/^\$\.\w+\[\d+\]/.test(path)) expect(key, path).not.toMatch(FORBIDDEN_KEY)
      if (typeof value === 'string') for (const s of secrets) expect(value.toLowerCase(), path).not.toContain(s.toLowerCase())
      if (typeof value === 'number') expect([HOME.lat, HOME.lng], path).not.toContain(value)
    }
  }
}

describe('L3 board and claim', () => {
  it('shows the walk with no address; 1 of 21 concurrent claims wins; the walk leaves every board', async () => {
    const owner = await readyOwner({ first: 'Prudence' })
    await q(`update public.households set address1 = '742 Evergreen Terrace', address2 = 'Apt 9' where id = $1`, [owner.household])
    const ownerRow = await one(`select email, phone from public.profiles where id = $1`, [owner.id])
    const secrets = ['742 Evergreen', 'Evergreen Terrace', 'Apt 9', '45419', 'Prudence', ownerRow.email, ownerRow.phone]
    const walkers: string[] = []
    for (let i = 0; i < 21; i++) walkers.push(await newWalker({ first: `Racer${i}` }))
    const shift = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + 50 * 3_600_000))
    const cfg = await getConfig()

    // On every board, through every path, with no address.
    for (const w of walkers.slice(0, 3)) {
      const api = await call(boardRoute.GET, { token: tok(w) })
      expect(api.status).toBe(200)
      expect(api.json.data.map((r: { id: string }) => r.id)).toContain(shift)
      expectNoAddress(api.json.data, secrets)
      expect(api.text).not.toMatch(/Evergreen|45419|Prudence/)
      const web = await loadBoard(w, cfg)
      expect(web.map((r) => r.id)).toContain(shift)
      expectNoAddress(web as unknown as Record<string, unknown>[], secrets)
      const sqlRows = await withUser(w, async (c) => (await c.query(`select * from public.board_shifts()`)).rows)
      expect(sqlRows.map((r) => r.id)).toContain(shift)
      for (const r of sqlRows) for (const k of Object.keys(r)) expect(k).not.toMatch(/address|street|zip|^lat$|^lng$|lockbox|door|phone|email/)
      expect(JSON.stringify(sqlRows)).not.toMatch(/Evergreen|45419|Prudence/)
    }

    // 21 walkers on 21 connections: open every transaction first so every claim reaches the database together.
    const clients = await Promise.all(walkers.map(() => pool.connect()))
    let results: { ok: boolean; code?: string }[]
    try {
      for (const [i, c] of clients.entries()) {
        await c.query('begin')
        await c.query(`set local role authenticated`)
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: walkers[i], role: 'authenticated' })])
      }
      results = await Promise.all(
        clients.map(async (c) => {
          const r = (await c.query(`select public.claim_shift($1, 'board') as r`, [shift])).rows[0].r
          await c.query('commit')
          return r
        }),
      )
    } finally {
      for (const c of clients) c.release()
    }
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    const losers = results.filter((r) => !r.ok)
    expect(losers).toHaveLength(20)
    expect(losers.every((r) => r.code === 'ALREADY_CLAIMED')).toBe(true)
    const row = await one(`select state, walker_id from public.shifts where id = $1`, [shift])
    expect(row).toEqual({ state: 'claimed', walker_id: walkers[results.findIndex((r) => r.ok)] })
    expect((await one(`select count(*)::int n from public.shift_events where shift_id = $1 and to_state = 'claimed'`, [shift])).n).toBe(1)

    // Gone from every board, the winner's included.
    for (const w of walkers) {
      const api = await call(boardRoute.GET, { token: tok(w) })
      expect(api.json.data.map((r: { id: string }) => r.id)).not.toContain(shift)
    }
    for (const w of walkers.slice(0, 3)) {
      expect((await loadBoard(w, cfg)).map((r) => r.id)).not.toContain(shift)
      expect((await withUser(w, async (c) => (await c.query(`select id from public.board_shifts()`)).rows)).map((r) => r.id)).not.toContain(shift)
    }
  })
})
