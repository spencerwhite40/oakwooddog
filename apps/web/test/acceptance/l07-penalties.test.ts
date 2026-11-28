import { describe, expect, it } from 'vitest'
import { balance, call, claimAs, fd, key, newWalker, one, q, readyOwner, shiftAt, signIn, tok } from './fixtures'

// L7 Penalties: the WP-3.7 matrix through the walker's own release paths (the web action and the app's
// release route): 30 hours out is free; 23 hours costs $10 and a strike; a re-claim by another walker 3
// hours before the start waives it, 1 hour before does not; a third strike inside 60 days deactivates and
// frees every future walk; a strike from day 61 and a voided strike do not count; a no-show costs $25 and a
// strike. Release times use the database clock, so each walk is placed that many hours from now.

const { releaseShiftAction } = await import('@/server/walkerActions')
const { runNoShowJob } = await import('@/lib/walkerJobs')
const { getConfig } = await import('@/lib/config')
const releaseRoute = await import('@/app/api/walker/shifts/[id]/release/route')

const HOUR = 3_600_000
const penalties = async (walker: string, shift: string) => ({
  strikes: await q(`select kind, voided_at is not null as voided from public.strikes where walker_id = $1 and shift_id = $2`, [walker, shift]),
  deductions: await q(`select amount_cents, reason, waived_at is not null as waived from public.deductions where walker_id = $1 and shift_id = $2`, [walker, shift]),
})

describe('L7 penalty matrix (WP-3.7)', () => {
  it('runs every row of the matrix', async () => {
    const cfg = await getConfig()
    expect(cfg.penalties).toMatchObject({ lateCancelHours: 24, lateCancelCents: 1000, noShowCents: 2500, waiverHoursBeforeStart: 2, strikeWindowDays: 60, strikesToDeactivate: 3 })
    const owner = await readyOwner()
    const walk = async (w: string, hoursOut: number) => {
      const s = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + hoursOut * HOUR))
      expect(await claimAs(w, s)).toMatchObject({ ok: true })
      return s
    }
    const release = async (w: string, s: string, via: 'web' | 'app' = 'web') => {
      if (via === 'app') return (await call(releaseRoute.POST, { token: tok(w), id: s, key: key(), body: { reason: 'sick' } })).json
      signIn(w)
      return releaseShiftAction({}, fd({ shiftId: s, reason: 'schedule' }))
    }

    // 30 hours out: free.
    const a = await newWalker()
    const s30 = await walk(a, 30)
    expect(await release(a, s30)).toMatchObject({ ok: true, penalized: false })
    expect(await penalties(a, s30)).toEqual({ strikes: [], deductions: [] })

    // 23 hours out: $10 and a strike (from the phone app too).
    const b = await newWalker()
    const s23 = await walk(b, 23)
    expect((await release(b, s23, 'app')).ok).toBe(true)
    expect(await penalties(b, s23)).toEqual({ strikes: [{ kind: 'late_cancel', voided: false }], deductions: [{ amount_cents: 1000, reason: 'late_cancel', waived: false }] })

    // 23 hours out, re-claimed by someone else 3 hours before the start: waived.
    const c = await newWalker()
    const rescuer = await newWalker()
    const w3 = await walk(c, 23)
    expect(await release(c, w3)).toMatchObject({ ok: true, penalized: true })
    await q(`update public.shifts set scheduled_start = now() + interval '3 hours' where id = $1`, [w3])
    expect(await claimAs(rescuer, w3)).toMatchObject({ ok: true })
    expect(await penalties(c, w3)).toEqual({ strikes: [{ kind: 'late_cancel', voided: true }], deductions: [{ amount_cents: 1000, reason: 'late_cancel', waived: true }] })

    // 23 hours out, re-claimed 1 hour before the start: not waived.
    const d = await newWalker()
    const w1 = await walk(d, 23)
    expect(await release(d, w1)).toMatchObject({ ok: true, penalized: true })
    await q(`update public.shifts set scheduled_start = now() + interval '1 hour' where id = $1`, [w1])
    expect(await claimAs(rescuer, w1)).toMatchObject({ ok: true })
    expect(await penalties(d, w1)).toEqual({ strikes: [{ kind: 'late_cancel', voided: false }], deductions: [{ amount_cents: 1000, reason: 'late_cancel', waived: false }] })

    // Third strike inside 60 days: deactivated, and every future walk goes back on the board.
    const e = await newWalker()
    await q(`insert into public.strikes (walker_id, kind, created_at) values ($1, 'late_cancel', now() - interval '59 days'), ($1, 'no_show', now() - interval '5 days')`, [e])
    const future1 = await walk(e, 72)
    const future2 = await walk(e, 120)
    const third = await walk(e, 6)
    expect(await release(e, third)).toMatchObject({ ok: true, penalized: true, deactivated: true })
    expect(await one(`select status, deactivation_reason from public.profiles where id = $1`, [e])).toEqual({ status: 'deactivated', deactivation_reason: 'three_strikes' })
    for (const s of [future1, future2]) expect(await one(`select state, walker_id from public.shifts where id = $1`, [s])).toEqual({ state: 'open', walker_id: null })
    expect(await claimAs(e, future1)).toMatchObject({ ok: false, code: 'DEACTIVATED' })

    // The same third strike with the oldest on day 61: not deactivated.
    const f = await newWalker()
    await q(`insert into public.strikes (walker_id, kind, created_at) values ($1, 'late_cancel', now() - interval '61 days'), ($1, 'no_show', now() - interval '5 days')`, [f])
    const rf = await release(f, await walk(f, 6))
    expect(rf).toMatchObject({ ok: true, penalized: true })
    expect((rf as { deactivated?: boolean }).deactivated ?? false).toBe(false)
    expect((await one(`select status from public.profiles where id = $1`, [f])).status).toBe('active')

    // A voided strike does not count.
    const g = await newWalker()
    await q(
      `insert into public.strikes (walker_id, kind, created_at, voided_at, void_reason) values ($1, 'no_show', now() - interval '3 days', now(), 'appeal upheld'), ($1, 'late_cancel', now() - interval '2 days', null, null)`,
      [g],
    )
    const rg = await release(g, await walk(g, 6))
    expect(rg).toMatchObject({ ok: true, penalized: true })
    expect((rg as { deactivated?: boolean }).deactivated ?? false).toBe(false)
    expect((await one(`select status from public.profiles where id = $1`, [g])).status).toBe('active')

    // No-show: past the grace minutes with no arrival, $25 and a strike, and the owner credited in full.
    const h = await newWalker()
    const missed = await walk(h, 30)
    const before = await balance(owner.household)
    await q(`update public.shifts set scheduled_start = now() - interval '16 minutes' where id = $1`, [missed])
    await runNoShowJob()
    expect((await one(`select state from public.shifts where id = $1`, [missed])).state).toBe('no_show')
    expect(await penalties(h, missed)).toEqual({ strikes: [{ kind: 'no_show', voided: false }], deductions: [{ amount_cents: 2500, reason: 'no_show', waived: false }] })
    expect((await balance(owner.household)) - before).toBe(2800)
  })
})
