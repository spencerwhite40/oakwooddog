import { describe, expect, it } from 'vitest'
import { balance, call, claimAs, newWalker, one, q, readyOwner, shiftAt } from './fixtures'

// Scenario: an unclaimed walk (E10), through the real cron route. Nothing happens more than 6 hours out; at 6
// hours the admins are alerted, at 3 hours the owner is told, and at 60 minutes the walk is cancelled by the
// system with a full credit and an admin task. Each step happens once. A claimed walk is never touched.
// The sweep reads the database clock, so the walk's start is moved relative to now() rather than the clock.

const route = await import('@/app/api/cron/unclaimed/route')
const CRON = process.env.CRON_SECRET!

const run = async () => {
  const r = await call(route.POST, { token: CRON, method: 'POST' })
  expect(r.status).toBe(200)
  return r.json as unknown as { ok: true; result: { alerted: number; noticed: number; cancelled: number } }
}
const startsIn = (shift: string, interval: string) => q(`update public.shifts set scheduled_start = now() + $2::interval where id = $1`, [shift, interval])
const notices = (shift: string) =>
  q(`select audience, kind, user_id from public.notification_outbox where data ->> 'shift_id' = $1 and kind like 'unclaimed%' order by id`, [shift])

describe('unclaimed walks', () => {
  it('alerts at 6 hours, tells the owner at 3 and cancels with full credit at 60 minutes', async () => {
    expect((await call(route.POST, { token: 'wrong', method: 'POST' })).status).toBe(401)
    const o = await readyOwner()
    const shift = await shiftAt(o.household, o.dogs, new Date(Date.now() + 48 * 3_600_000))
    // A claimed walk at the same time is left alone at every step.
    const taken = await shiftAt(o.household, o.dogs, new Date(Date.now() + 48 * 3_600_000))
    expect(await claimAs(await newWalker(), taken)).toMatchObject({ ok: true })
    const price = (await one(`select customer_price_cents p from public.shifts where id = $1`, [shift])).p

    for (const s of [shift, taken]) await startsIn(s, '6 hours 5 minutes')
    await run()
    expect(await notices(shift)).toEqual([])

    for (const s of [shift, taken]) await startsIn(s, '5 hours 55 minutes')
    await run()
    expect(await notices(shift)).toEqual([{ audience: 'admins', kind: 'unclaimed_alert', user_id: null }])
    await run()
    expect(await notices(shift)).toHaveLength(1)

    for (const s of [shift, taken]) await startsIn(s, '2 hours 55 minutes')
    await run()
    expect(await notices(shift)).toEqual([
      { audience: 'admins', kind: 'unclaimed_alert', user_id: null },
      { audience: 'user', kind: 'unclaimed_notice', user_id: o.id },
    ])
    expect(await one(`select state from public.shifts where id = $1`, [shift])).toEqual({ state: 'open' })

    const before = await balance(o.household)
    for (const s of [shift, taken]) await startsIn(s, '59 minutes')
    const r = await run()
    expect(r.result.cancelled).toBeGreaterThanOrEqual(1)
    expect(await one(`select state, cancelled_by, cancel_reason, cancel_fee_cents, cancel_credit_cents from public.shifts where id = $1`, [shift])).toEqual({
      state: 'cancelled',
      cancelled_by: 'system',
      cancel_reason: 'unclaimed',
      cancel_fee_cents: 0,
      cancel_credit_cents: price,
    })
    expect((await balance(o.household)) - before).toBe(price)
    expect(await one(`select reason::text, delta_cents from public.credit_ledger where shift_id = $1`, [shift])).toEqual({ reason: 'unclaimed_cancel', delta_cents: price })
    expect((await notices(shift)).at(-1)).toEqual({ audience: 'user', kind: 'unclaimed_cancelled', user_id: o.id })
    expect(await one(`select count(*)::int n from public.admin_tasks where shift_id = $1 and kind = 'unclaimed_cancelled'`, [shift])).toEqual({ n: 1 })

    // Once only, and the claimed walk was never touched.
    await run()
    expect((await one(`select count(*)::int n from public.credit_ledger where shift_id = $1`, [shift])).n).toBe(1)
    expect(await one(`select state, admin_alerted_at, owner_noticed_at from public.shifts where id = $1`, [taken])).toEqual({ state: 'claimed', admin_alerted_at: null, owner_noticed_at: null })
    expect(await notices(taken)).toEqual([])
  })
})
