import { beforeAll, describe, expect, it, vi } from 'vitest'
import { approvedWalker, ownerWithDog, openShift, pool, refused, rpc, sql } from '../../../packages/db/test/helpers'

// WP-3.6 claim: one winner under a race, pay locks at claim, a dog-count change releases with no penalty.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.2.3' }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { claimShiftAction } = await import('@/server/walkerActions')
const { runPayJob, releaseWithoutPenalty } = await import('@/lib/walkerJobs')
const { getConfig } = await import('@/lib/config')
const { loadShiftDetail } = await import('@/lib/walkerShift')

const signInAs = (uid: string) => {
  jar.clear()
  jar.set(DEV_COOKIE, signDev(uid))
}
const fd = (o: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) f.set(k, v)
  return f
}
const shiftRow = async (id: string) =>
  (await sql(`select state, walker_id, claim_source, locked_pay_cents, locked_rate_cents_per_hr, posted_pay_cents, posted_rate_cents_per_hr from public.shifts where id = $1`, [id])).rows[0]

let home: Awaited<ReturnType<typeof ownerWithDog>>
const walkers: string[] = []

beforeAll(async () => {
  home = await ownerWithDog('ClaimOwner')
  for (let i = 0; i < 20; i++) walkers.push(await approvedWalker(`Racer${i}`))
})

describe('20 walkers claim one walk at once', () => {
  it('has exactly one winner, on 20 separate connections', async () => {
    const shift = await openShift(home.hh, home.dog, 50)
    // Open every transaction first, so all 20 calls hit the database together.
    const clients = await Promise.all(walkers.map(() => pool.connect()))
    try {
      for (const [i, c] of clients.entries()) {
        await c.query('begin')
        await c.query(`set local role authenticated`)
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: walkers[i], role: 'authenticated' })])
      }
      const results = await Promise.all(
        clients.map(async (c) => {
          const r = (await c.query(`select public.claim_shift($1, 'board') as r`, [shift])).rows[0].r
          await c.query('commit')
          return r as { ok: boolean; code?: string; data?: { locked_pay_cents: number } }
        }),
      )
      const wins = results.filter((r) => r.ok)
      expect(wins).toHaveLength(1)
      expect(results.filter((r) => !r.ok).every((r) => r.code === 'ALREADY_CLAIMED')).toBe(true)
      const row = await shiftRow(shift)
      expect(row.state).toBe('claimed')
      expect(walkers).toContain(row.walker_id)
      expect(row.walker_id).toBe(walkers[results.findIndex((r) => r.ok)])
      const events = (await sql(`select count(*)::int n from public.shift_events where shift_id = $1 and to_state = 'claimed'`, [shift])).rows[0].n
      expect(events).toBe(1)
    } finally {
      for (const c of clients) c.release()
    }
  })

  it('the app path gives the loser the next best walks (P-30)', async () => {
    const taken = await openShift(home.hh, home.dog, 60)
    const other = await openShift(home.hh, home.dog, 70)
    signInAs(walkers[0]!)
    const first = await claimShiftAction({}, fd({ shiftId: taken }))
    expect(first.ok).toBe(true)
    signInAs(walkers[1]!)
    const second = await claimShiftAction({}, fd({ shiftId: taken }))
    expect(second.ok).toBe(false)
    expect(second.code).toBe('ALREADY_CLAIMED')
    expect(second.nextBest?.map((n) => n.id)).toContain(other)
    expect(second.nextBest?.map((n) => n.id)).not.toContain(taken)
  })

  it('refuses a bad id and an auto-book claim from a walker', async () => {
    signInAs(walkers[2]!)
    expect((await claimShiftAction({}, fd({ shiftId: 'nope' }))).ok).toBe(false)
    const s = await openShift(home.hh, home.dog, 80)
    const r = await rpc(walkers[2]!, 'claim_shift', [s, 'auto_book'])
    expect(r.ok).toBe(false)
    await refused(rpc(walkers[2]!, 'claim_shift_internal', [s, walkers[2], 'auto_book']))
  })
})

describe('pay locks at claim', () => {
  it('keeps the claimed pay when the pay job runs later', async () => {
    const shift = await openShift(home.hh, home.dog, 70, { posted_pay_cents: 1167, posted_rate_cents_per_hr: 2000 })
    const r = await rpc(walkers[3]!, 'claim_shift', [shift, 'board'])
    expect(r.ok).toBe(true)
    expect(r.data.locked_pay_cents).toBe(1167)
    expect(r.data.locked_rate_cents_per_hr).toBe(2000)
    // 65 hours later the ramp is at its top, but this walk is no longer open.
    const later = new Date(Date.now() + 65 * 3600_000)
    await runPayJob(later)
    const row = await shiftRow(shift)
    expect(row.locked_pay_cents).toBe(1167)
    expect(row.locked_rate_cents_per_hr).toBe(2000)
    expect(row.posted_rate_cents_per_hr).toBe(2000)
  })

  it('shows the locked pay and the address only to the walker who holds it', async () => {
    const cfg = await getConfig()
    const shift = await openShift(home.hh, home.dog, 90)
    const before = await loadShiftDetail(walkers[4]!, shift, cfg)
    expect(before?.kind).toBe('open')
    expect(JSON.stringify(before)).not.toContain('1 Oak Ave')
    expect((await rpc(walkers[4]!, 'claim_shift', [shift, 'board'])).ok).toBe(true)
    const mine = await loadShiftDetail(walkers[4]!, shift, cfg)
    expect(mine?.kind).toBe('mine')
    if (mine?.kind === 'mine') {
      expect(mine.address.address1).toBe('1 Oak Ave')
      expect(mine.breakdown.payCents).toBe(1167)
      expect(mine.release?.penalized).toBe(false)
    }
    const stranger = await loadShiftDetail(walkers[5]!, shift, cfg)
    expect(stranger).toBeNull()
  })
})

describe('a dog-count change releases the walker with no penalty', () => {
  it('re-posts the walk, prices it fresh, and charges nothing', async () => {
    const shift = await openShift(home.hh, home.dog, 10)
    expect((await rpc(walkers[6]!, 'claim_shift', [shift, 'board'])).ok).toBe(true)
    // The owner adds a second dog: the walk now needs a fresh price and a walker who takes two.
    await sql(`update public.shifts set dog_count = 2, dog_ids = array[$2::uuid, $2::uuid] where id = $1`, [shift, home.dog])
    const r = await releaseWithoutPenalty(shift, 'dog_count_changed')
    expect(r.ok).toBe(true)
    const row = await shiftRow(shift)
    expect(row.state).toBe('open')
    expect(row.walker_id).toBeNull()
    expect(row.posted_rate_cents_per_hr).toBeGreaterThan(0)
    const strikes = (await sql(`select count(*)::int n from public.strikes where walker_id = $1`, [walkers[6]])).rows[0].n
    const deductions = (await sql(`select count(*)::int n from public.deductions where walker_id = $1`, [walkers[6]])).rows[0].n
    expect(strikes).toBe(0)
    expect(deductions).toBe(0)
    const notice = (await sql(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'shift_released_no_penalty'`, [walkers[6]])).rows[0].n
    expect(notice).toBe(1)
  })

  it('cannot be called by a walker', async () => {
    const shift = await openShift(home.hh, home.dog, 30)
    expect((await rpc(walkers[7]!, 'claim_shift', [shift, 'board'])).ok).toBe(true)
    await refused(rpc(walkers[7]!, 'system_release_shift', [shift, 'dog_count_changed']))
  })
})
