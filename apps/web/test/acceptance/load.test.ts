import { describe, expect, it } from 'vitest'
import { HOME, call, claimAs, key, newWalker, note, one, q, readyOwner, shiftAt, tok } from './fixtures'
import { pool, rpc } from '../../../../packages/db/test/helpers'

// S-06 load: 200 board reads through the API route, 20 claims at once on separate connections (two walkers for
// each of ten walks), and 50 walks posting route points through the API route at the same time. The only hard
// assertions are correctness: every request answers, no walk is claimed twice, every point is stored once.
// Timings are printed for the report and never fail the test (they depend on the machine).

const boardRoute = await import('@/app/api/walker/board/route')
const pointsRoute = await import('@/app/api/walker/shifts/[id]/points/route')

const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b)
  const p = (x: number) => s[Math.min(s.length - 1, Math.floor((x / 100) * s.length))]!
  return { n: s.length, p50: Math.round(p(50)), p95: Math.round(p(95)), max: Math.round(s[s.length - 1]!) }
}
const timed = async <T>(f: () => Promise<T>): Promise<[T, number]> => {
  const t = performance.now()
  const r = await f()
  return [r, performance.now() - t]
}

describe('S-06 load', () => {
  it('serves 200 board reads, 20 simultaneous claims and 50 walks posting points, with no double claim', async () => {
    const owners = await Promise.all([0, 1, 2, 3, 4].map(() => readyOwner()))
    const report: Record<string, unknown> = {}

    // Board: twenty open walks, read 200 times by ten walkers, twenty requests at a time.
    const readers: string[] = []
    for (let i = 0; i < 10; i++) readers.push(await newWalker())
    const open: string[] = []
    for (let i = 0; i < 20; i++) {
      const o = owners[i % owners.length]!
      open.push(await shiftAt(o.household, o.dogs, new Date(Date.now() + (30 + i * 3) * 3_600_000)))
    }
    const reads: number[] = []
    const t0 = performance.now()
    for (let wave = 0; wave < 10; wave++) {
      const res = await Promise.all(readers.concat(readers).map((w) => timed(() => call(boardRoute.GET, { token: tok(w) }))))
      for (const [r, ms] of res) {
        expect(r.status).toBe(200)
        reads.push(ms)
      }
    }
    report.board = { ...stats(reads), totalMs: Math.round(performance.now() - t0) }
    expect(reads).toHaveLength(200)

    // Claims: 20 walkers on 20 connections, two for each of ten walks, all at once.
    const claimers: string[] = []
    for (let i = 0; i < 20; i++) claimers.push(await newWalker())
    const targets = open.slice(0, 10)
    const clients = await Promise.all(claimers.map(() => pool.connect()))
    let results: { shift: string; walker: string; ok: boolean; code?: string; ms: number }[]
    try {
      for (const [i, c] of clients.entries()) {
        await c.query('begin')
        await c.query(`set local role authenticated`)
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: claimers[i], role: 'authenticated' })])
      }
      const t1 = performance.now()
      results = await Promise.all(
        clients.map(async (c, i) => {
          const shift = targets[i % targets.length]!
          const start = performance.now()
          const r = (await c.query(`select public.claim_shift($1, 'board') as r`, [shift])).rows[0].r
          await c.query('commit')
          return { shift, walker: claimers[i]!, ok: r.ok as boolean, code: r.code as string | undefined, ms: performance.now() - start }
        }),
      )
      report.claims = { ...stats(results.map((r) => r.ms)), totalMs: Math.round(performance.now() - t1) }
    } finally {
      for (const c of clients) c.release()
    }
    for (const shift of targets) {
      const mine = results.filter((r) => r.shift === shift)
      expect(mine.filter((r) => r.ok)).toHaveLength(1)
      expect(mine.filter((r) => !r.ok).map((r) => r.code)).toEqual(['ALREADY_CLAIMED'])
      const row = await one(`select state, walker_id from public.shifts where id = $1`, [shift])
      expect(row).toEqual({ state: 'claimed', walker_id: mine.find((r) => r.ok)!.walker })
      expect((await one(`select count(*)::int n from public.shift_events where shift_id = $1 and to_state = 'claimed'`, [shift])).n).toBe(1)
    }

    // Points: 50 walkers, each arrived at their own walk, post a batch of points at the same moment.
    const walks: { shift: string; walker: string }[] = []
    for (let i = 0; i < 50; i++) {
      const o = owners[i % owners.length]!
      const w = await newWalker()
      const shift = await shiftAt(o.household, o.dogs, new Date(Date.now() + (100 + i * 3) * 3_600_000))
      expect(await claimAs(w, shift)).toMatchObject({ ok: true })
      await q(`update public.shifts set scheduled_start = now() + interval '5 minutes' where id = $1`, [shift])
      const a = await rpc(w, 'mark_arrived', [shift, HOME.lat, HOME.lng, false])
      expect(a).toMatchObject({ ok: true })
      walks.push({ shift, walker: w })
    }
    const base = Date.now()
    const batch = (i: number) =>
      Array.from({ length: 10 }, (_, k) => ({ lat: HOME.lat + k * 0.0002, lng: HOME.lng + i * 0.00001, accuracy_m: 6, recorded_at: new Date(base + k * 5000).toISOString() }))
    const t2 = performance.now()
    const posted = await Promise.all(walks.map((x, i) => timed(() => call(pointsRoute.POST, { token: tok(x.walker), id: x.shift, key: key(), body: { points: batch(i) } }))))
    report.points = { ...stats(posted.map(([, ms]) => ms)), totalMs: Math.round(performance.now() - t2), pointsPerWalk: 10 }
    for (const [r] of posted) expect(r.status, r.text).toBeLessThan(300)
    const counts = await q(`select shift_id, count(*)::int n from public.location_points where shift_id = any($1) group by shift_id`, [walks.map((x) => x.shift)])
    expect(counts).toHaveLength(50)
    expect(counts.every((c) => c.n === 10)).toBe(true)

    note('S-06', report)
  }, 120_000)
})
