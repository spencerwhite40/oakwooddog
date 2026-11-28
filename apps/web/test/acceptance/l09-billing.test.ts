import { beforeAll, describe, expect, it } from 'vitest'
import { at, balance, dayFromToday, newWalker, one, q, readyOwner, saveCard, stripe, type Owner } from './fixtures'

// L9 Billing on a controllable clock: Sunday 18:00 plan billing charges next week in advance and creates its
// shifts; a failed charge retries at 24 and 48 hours, then pauses the plan; an owner cancellation at 25 hours
// is free, at 20 hours costs 50% and at 8 hours costs 75%, with the remainder credited.

const { addHours, addLocalDays, weekdayOf, weekEndSunday, localDate } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { startPlan } = await import('@/server/plans')
const { runBilling } = await import('@/server/billing')
const { bookOneOff } = await import('@/server/booking')
const { cancelWalk } = await import('@/server/walkChanges')

const TZ = 'America/New_York'
let wed = dayFromToday(3)
while (weekdayOf(wed) !== 3) wed = addLocalDays(wed, 1)
const sunday = weekEndSunday(wed)
const nextMonday = addLocalDays(sunday, 1)

beforeAll(async () => {
  await q(`delete from public.holidays`)
  for (let i = 0; i < 4; i++) await newWalker()
})

let slot = 0
async function withPlan(o: Owner) {
  const time = `${String(7 + slot++).padStart(2, '0')}:00`
  const visits = [1, 3, 5].map((weekday) => ({ service: 'walk30', weekday, startLocalTime: time, dogIds: o.dogs }))
  const r = await startPlan(o.session, { visits, startDate: wed }, at(addLocalDays(wed, -1), '12:00'))
  if (!r.ok) throw new Error(r.message)
  return r.planId
}
const weekOrder = (planId: string, monday: string) => one(`select * from public.orders where plan_id = $1 and period_start = $2`, [planId, monday])

describe('L9 billing', () => {
  it('bills Sunday at 18:00 for next week and creates its shifts', async () => {
    const price = (await getConfig()).prices.walk30.recurring
    const o = await readyOwner()
    await saveCard(o)
    const planId = await withPlan(o)
    await runBilling(at(sunday, '17:59'))
    expect(await weekOrder(planId, nextMonday)).toBeUndefined()
    const run = await runBilling(at(sunday, '18:00'))
    expect(run.billed).toBeGreaterThanOrEqual(1)
    const order = await weekOrder(planId, nextMonday)
    expect(order).toMatchObject({ status: 'paid', kind: 'plan_week', amount_cents: 3 * price, card_cents: 3 * price })
    expect(stripe().intents.get(order.stripe_payment_intent_id)).toMatchObject({ amount: 3 * price, status: 'succeeded' })
    const shifts = await q(`select scheduled_start, state, tier from public.shifts where order_id = $1 order by scheduled_start`, [order.id])
    expect(shifts.map((s) => localDate(new Date(s.scheduled_start), TZ))).toEqual([nextMonday, addLocalDays(nextMonday, 2), addLocalDays(nextMonday, 4)])
    expect(shifts.every((s) => s.state === 'open' && s.tier === 'recurring')).toBe(true)
    // Running again the same evening bills nothing twice.
    await runBilling(at(sunday, '19:00'))
    expect((await one(`select count(*)::int n from public.orders where plan_id = $1 and period_start = $2`, [planId, nextMonday])).n).toBe(1)
  })

  it('retries a failed charge at 24 and 48 hours, then pauses the plan', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const planId = await withPlan(o)
    await saveCard(o, '4000000000000341')
    const t0 = at(sunday, '18:00')
    await runBilling(t0)
    let order = await weekOrder(planId, nextMonday)
    expect(order).toMatchObject({ status: 'failed', failure_count: 1 })
    expect(new Date(order.next_retry_at).toISOString()).toBe(addHours(t0, 24).toISOString())
    expect((await one(`select count(*)::int n from public.shifts where order_id = $1`, [order.id])).n).toBe(0)
    await runBilling(addHours(t0, 23))
    expect((await weekOrder(planId, nextMonday)).failure_count).toBe(1)
    await runBilling(addHours(t0, 24))
    order = await weekOrder(planId, nextMonday)
    expect(order.failure_count).toBe(2)
    expect(new Date(order.next_retry_at).toISOString()).toBe(addHours(t0, 48).toISOString())
    const run = await runBilling(addHours(t0, 48))
    expect(run.paused).toBeGreaterThanOrEqual(1)
    expect(await weekOrder(planId, nextMonday)).toMatchObject({ status: 'failed', failure_count: 3, next_retry_at: null })
    expect(await one(`select status, paused_reason from public.plans where id = $1`, [planId])).toEqual({ status: 'paused', paused_reason: 'payment' })
    const kinds = (await q(`select kind from public.notification_outbox where user_id = $1`, [o.id])).map((r) => r.kind)
    expect(kinds.filter((k) => k === 'payment_failed')).toHaveLength(3)
    expect(kinds).toContain('plan_paused')
  })

  it('cancels free at 25 hours, at 50% at 20 hours and at 75% at 8 hours, crediting the rest', async () => {
    const cfg = await getConfig()
    const price = cfg.prices.walk30.oneOff
    const o = await readyOwner()
    await saveCard(o)
    const day = dayFromToday(12)
    for (const [hours, pct, time] of [
      [25, 0, '09:00'],
      [20, 50, '11:00'],
      [8, 75, '13:00'],
    ] as const) {
      const start = at(day, time)
      const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: false }, addHours(start, -72))
      if (!b.ok) throw new Error(b.message)
      expect(b.chargedCents).toBe(price)
      const before = await balance(o.household)
      const fee = Math.round((price * pct) / 100)
      const r = await cancelWalk(o.session, { shiftId: b.shiftId }, addHours(start, -hours))
      expect({ hours, ...r }).toMatchObject({ hours, ok: true, feeCents: fee, toCreditCents: price - fee, toCardCents: 0 })
      expect((await balance(o.household)) - before).toBe(price - fee)
      expect(await one(`select state, cancel_fee_cents from public.shifts where id = $1`, [b.shiftId])).toEqual({ state: 'cancelled', cancel_fee_cents: fee })
    }
  })
})
