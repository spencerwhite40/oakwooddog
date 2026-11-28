import { beforeAll, describe, expect, it, vi } from 'vitest'
import { approvedWalker, ownerWithDog, openShift, pool, sql } from '../../../packages/db/test/helpers'

// WP-3.3 pay recompute job: pay climbs the ramp as the walk nears, never drops, stays in the band,
// writes pay_history, and two overlapping runs never both work. Cron routes need the bearer secret.

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
  headers: async () => new Headers(),
}))
process.env.CRON_SECRET = 'test-cron-secret-0123456789'

const { runPayJob } = await import('@/lib/walkerJobs')
const { getConfig } = await import('@/lib/config')
const payRoute = await import('@/app/api/cron/pay/route')
const unclaimedRoute = await import('@/app/api/cron/unclaimed/route')
const noShowRoute = await import('@/app/api/cron/no-shows/route')
const autobookRoute = await import('@/app/api/cron/autobook/route')

const HOUR = 3600_000
let home: Awaited<ReturnType<typeof ownerWithDog>>

beforeAll(async () => {
  home = await ownerWithDog('PayOwner')
})

const posted = async (id: string) =>
  (await sql(`select posted_rate_cents_per_hr as rate, posted_pay_cents as pay, take_floor_applied from public.shifts where id = $1`, [id])).rows[0] as {
    rate: number
    pay: number
    take_floor_applied: boolean
  }

describe('pay recompute (E4)', () => {
  it('rises along the ramp as the clock moves, never drops, and stays in the band', async () => {
    const cfg = await getConfig()
    const start = Date.now() + 80 * HOUR
    const shift = await openShift(home.hh, home.dog, 80, { posted_pay_cents: null, posted_rate_cents_per_hr: null })
    const seen: number[] = []
    // Run the job as if it were 80, 60, 40, 20, 10, 4 and 1 hours before the walk.
    for (const hoursOut of [80, 60, 40, 20, 10, 4, 1]) {
      const r = await runPayJob(new Date(start - hoursOut * HOUR), cfg)
      expect('skipped' in r).toBe(false)
      const p = await posted(shift)
      seen.push(p.rate)
      expect(p.rate).toBeGreaterThanOrEqual(cfg.pay.bandMinCentsPerHr)
      expect(p.rate).toBeLessThanOrEqual(cfg.pay.bandMaxCentsPerHr)
      expect(p.pay).toBeGreaterThan(0)
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]!)
    expect(seen.at(-1)!).toBeGreaterThan(seen[0]!)
    const history = (await sql(`select rate_cents_per_hr from public.pay_history where shift_id = $1 order by computed_at`, [shift])).rows.map((r) => r.rate_cents_per_hr)
    expect(history.length).toBeGreaterThanOrEqual(2)
    expect(history).toEqual([...history].sort((a, b) => a - b))
  })

  it('does not lower pay when a later run would compute less', async () => {
    const cfg = await getConfig()
    const shift = await openShift(home.hh, home.dog, 30, { posted_pay_cents: 1750, posted_rate_cents_per_hr: 3000 })
    await runPayJob(new Date(), cfg)
    const p = await posted(shift)
    expect(p.rate).toBe(3000)
    expect(p.pay).toBe(1750)
  })

  it('tells walkers who saved a walk when its pay goes up', async () => {
    const cfg = await getConfig()
    const shift = await openShift(home.hh, home.dog, 72, { posted_pay_cents: 1167, posted_rate_cents_per_hr: 2000 })
    const fan = await approvedWalker('Fan')
    await sql(`insert into public.shift_favorites (walker_id, shift_id) values ($1, $2)`, [fan, shift])
    await runPayJob(new Date(Date.now() + 70 * HOUR), cfg)
    expect((await posted(shift)).rate).toBeGreaterThan(2000)
    const n = (await sql(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'pay_increased' and data->>'shift_id' = $2`, [fan, shift])).rows[0].n
    expect(n).toBe(1)
  })

  it('skips a run while another one holds the lock', async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`select pg_advisory_xact_lock(hashtextextended('job:pay', 0))`)
      expect(await runPayJob()).toEqual({ skipped: true })
      await c.query('rollback')
    } finally {
      c.release()
    }
    expect('skipped' in (await runPayJob())).toBe(false)
  })
})

describe('cron routes', () => {
  const call = (handler: (r: Request) => Promise<Response>, auth?: string) =>
    handler(new Request('http://localhost/api/cron/x', { method: 'POST', headers: auth ? { authorization: auth } : {} }))

  it('refuse a call with no secret or the wrong one', async () => {
    for (const route of [payRoute, unclaimedRoute, noShowRoute, autobookRoute]) {
      expect((await call(route.POST)).status).toBe(401)
      expect((await call(route.GET, 'Bearer wrong')).status).toBe(401)
      expect((await call(route.GET, 'test-cron-secret-0123456789')).status).toBe(401)
    }
  })

  it('run the job with the right bearer token', async () => {
    const res = await call(payRoute.POST, 'Bearer test-cron-secret-0123456789')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.result.pay.checked).toBeGreaterThan(0)
    for (const route of [unclaimedRoute, noShowRoute, autobookRoute]) {
      const r = await call(route.GET, 'Bearer test-cron-secret-0123456789')
      expect(r.status).toBe(200)
      expect((await r.json()).ok).toBe(true)
    }
  })
})
