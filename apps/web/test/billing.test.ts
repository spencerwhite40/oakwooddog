import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, clearHolidays, freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'

const { addHours, addLocalDays, localDate, weekdayOf, weekEndSunday } = await import('@opc/core')
const { defaults } = await import('@opc/config')
const { startPlan, pausePlan, cancelPlan } = await import('@/server/plans')
const { runBilling, retryMyPayment, loadBilling } = await import('@/server/billing')
const { GET: cron } = await import('@/app/api/cron/billing/route')

const tz = 'America/New_York'
const price = defaults.prices.walk30.recurring
const today = localDate(new Date(), tz)
let wed = addLocalDays(today, 3)
while (weekdayOf(wed) !== 3) wed = addLocalDays(wed, 1)
const sunday = weekEndSunday(wed)
const nextMonday = addLocalDays(sunday, 1)

let slot = 0
const visits = (dogs: string[]) => {
  const time = `${String(7 + slot++).padStart(2, '0')}:00`
  return [1, 3, 5].map((weekday) => ({ service: 'walk30' as const, weekday, startLocalTime: time, dogIds: dogs }))
}

let restoreHolidays: () => Promise<void>
beforeAll(async () => {
  restoreHolidays = await clearHolidays()
  for (let i = 0; i < 3; i++) await freeWalker()
})
afterAll(async () => {
  await restoreHolidays()
  await retireWalkers()
})

async function withPlan(): Promise<Owner & { planId: string }> {
  const o = await readyOwner()
  await saveCard(o)
  const r = await startPlan(o.session, { visits: visits(o.dogs), startDate: wed }, await at(addLocalDays(wed, -1), '12:00'))
  if (!r.ok) throw new Error(r.message)
  return { ...o, planId: r.planId }
}

const planRow = async (id: string) =>
  (await q(`select status, paused_reason, to_char(paid_through, 'YYYY-MM-DD') pt, ends_at from public.plans where id = $1`, [id]))[0]
const weekOrder = async (planId: string, monday: string) =>
  (await q(`select * from public.orders where plan_id = $1 and period_start = $2`, [planId, monday]))[0]

describe('Sunday billing job (E7)', () => {
  it('waits for Sunday 18:00, then charges next week in advance and opens its shifts, once', async () => {
    const o = await withPlan()
    await runBilling(await at(sunday, '17:59'))
    expect(await weekOrder(o.planId, nextMonday)).toBeUndefined()

    const run = await runBilling(await at(sunday, '18:00'))
    expect(run.billed).toBeGreaterThanOrEqual(1)
    const order = await weekOrder(o.planId, nextMonday)
    expect(order).toMatchObject({ status: 'paid', kind: 'plan_week', amount_cents: 3 * price, card_cents: 3 * price })
    const shifts = await q(`select scheduled_start from public.shifts where order_id = $1 order by scheduled_start`, [order.id])
    expect(shifts.map((s) => localDate(new Date(s.scheduled_start), tz))).toEqual([nextMonday, addLocalDays(nextMonday, 2), addLocalDays(nextMonday, 4)])
    expect((await planRow(o.planId)).pt).toBe(addLocalDays(sunday, 7))

    await runBilling(await at(sunday, '19:00'))
    expect((await q(`select count(*)::int n from public.orders where plan_id = $1`, [o.planId]))[0].n).toBe(2)
    expect((await q(`select count(*)::int n from public.shifts where order_id = $1`, [order.id]))[0].n).toBe(3)
  })

  it('retries a failed charge at 24 and 48 hours, then pauses the plan', async () => {
    const o = await withPlan()
    await saveCard(o, '4000000000000341') // the new default card declines
    const t0 = await at(sunday, '18:00')
    await runBilling(t0)
    let order = await weekOrder(o.planId, nextMonday)
    expect(order).toMatchObject({ status: 'failed', failure_count: 1, failure_message: 'Your card was declined.' })
    expect(new Date(order.next_retry_at).toISOString()).toBe(addHours(t0, 24).toISOString())
    expect((await q(`select count(*)::int n from public.shifts where order_id = $1`, [order.id]))[0].n).toBe(0)
    expect((await planRow(o.planId)).pt).toBe(sunday)

    await runBilling(addHours(t0, 23))
    expect((await weekOrder(o.planId, nextMonday)).failure_count).toBe(1)

    await runBilling(addHours(t0, 24))
    order = await weekOrder(o.planId, nextMonday)
    expect(order.failure_count).toBe(2)
    expect(new Date(order.next_retry_at).toISOString()).toBe(addHours(t0, 48).toISOString())

    const run = await runBilling(addHours(t0, 48))
    expect(run.paused).toBeGreaterThanOrEqual(1)
    order = await weekOrder(o.planId, nextMonday)
    expect(order).toMatchObject({ status: 'failed', failure_count: 3, next_retry_at: null })
    expect(await planRow(o.planId)).toMatchObject({ status: 'paused', paused_reason: 'payment' })
    const kinds = (await q(`select kind from public.notification_outbox where user_id = $1 order by id`, [o.id])).map((r) => r.kind)
    expect(kinds.filter((k) => k === 'payment_failed')).toHaveLength(3)
    expect(kinds).toContain('plan_paused')
    expect((await q(`select count(*)::int n from public.admin_tasks where kind = 'plan_paused' and household_id = $1`, [o.household]))[0].n).toBe(1)

    // A payment pause waits for the owner: the next Sunday bills nothing.
    await runBilling(await at(addLocalDays(sunday, 7), '18:00'))
    expect((await q(`select count(*)::int n from public.orders where plan_id = $1`, [o.planId]))[0].n).toBe(2)

    // P-29: a new card and a retry pay for the visits still ahead and lift the pause.
    const page = await loadBilling(o.session, addHours(t0, 49))
    expect(page.pausedForPayment).toBe(true)
    expect(page.failed.map((f) => f.id)).toEqual([order.id])
    await saveCard(o, '4242424242424242')
    const retry = await retryMyPayment(o.session, { orderId: order.id }, addHours(t0, 49))
    expect(retry).toMatchObject({ ok: true, data: { kind: 'paid' } })
    order = await weekOrder(o.planId, nextMonday)
    expect(order).toMatchObject({ status: 'paid', amount_cents: 2 * price })
    expect((await q(`select count(*)::int n from public.shifts where order_id = $1`, [order.id]))[0].n).toBe(2)
    expect(await planRow(o.planId)).toMatchObject({ status: 'active', paused_reason: null })
  })

  it('skips weeks an owner paused, then resumes and bills', async () => {
    const o = await withPlan()
    const p = await pausePlan(o.session, { planId: o.planId, weeks: 1 })
    expect(p.ok).toBe(true)
    await runBilling(await at(sunday, '18:00'))
    expect(await weekOrder(o.planId, nextMonday)).toBeUndefined()
    expect((await planRow(o.planId)).pt).toBe(addLocalDays(sunday, 7))
    await runBilling(await at(addLocalDays(sunday, 7), '18:00'))
    expect(await weekOrder(o.planId, addLocalDays(nextMonday, 7))).toMatchObject({ status: 'paid' })
    expect((await planRow(o.planId)).status).toBe('active')
  })

  it('bills an ending plan only up to its end, then ends it', async () => {
    const o = await withPlan()
    const c = await cancelPlan(o.session, { planId: o.planId }, await at(addLocalDays(wed, 1), '09:00'))
    expect(c.ok).toBe(true)
    const endsAt = await at(addLocalDays(wed, 28), '00:00')
    for (let w = 0; w < 5; w++) await runBilling(await at(addLocalDays(sunday, 7 * w), '18:00'))
    const last = await weekOrder(o.planId, addLocalDays(nextMonday, 21))
    // The last billed week holds only the Monday before the minimum ends on the Wednesday.
    expect(last).toMatchObject({ status: 'paid', amount_cents: price })
    expect(await weekOrder(o.planId, addLocalDays(nextMonday, 28))).toBeUndefined()
    await runBilling(endsAt)
    expect((await planRow(o.planId)).status).toBe('ended')
  })
})

describe('cron route', () => {
  it('needs the bearer secret', async () => {
    process.env.CRON_SECRET = 'test-cron-secret'
    expect((await cron(new Request('http://x/api/cron/billing'))).status).toBe(401)
    expect((await cron(new Request('http://x/api/cron/billing', { headers: { authorization: 'Bearer wrong' } }))).status).toBe(401)
    const ok = await cron(new Request('http://x/api/cron/billing', { headers: { authorization: 'Bearer test-cron-secret' } }))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ ok: true })
    delete process.env.CRON_SECRET
    expect((await cron(new Request('http://x/api/cron/billing', { headers: { authorization: 'Bearer ' } }))).status).toBe(401)
  })
})

describe('billing page (O-12)', () => {
  it('lists receipts with their lines and the upcoming charge', async () => {
    const o = await withPlan()
    const page = await loadBilling(o.session, await at(addLocalDays(wed, -1), '13:00'))
    expect(page.cards).toHaveLength(1)
    expect(page.cardLabels[page.cards[0]!.id]).toBe('Visa ending in 4242')
    expect(page.orders).toHaveLength(1)
    expect(page.orders[0]).toMatchObject({ status: 'paid', amountCents: 2 * price, kind: 'plan_week' })
    expect(page.orders[0]!.receiptUrl).toMatch(/^https:\/\//)
    expect(page.orders[0]!.lines).toHaveLength(2)
    expect(page.plans[0]).toMatchObject({ nextChargeOn: sunday, weeklyCents: 3 * price })
    const other = await readyOwner()
    expect((await loadBilling(other.session)).orders).toEqual([])
  })
})
