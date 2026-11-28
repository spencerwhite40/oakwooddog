import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, clearHolidays, freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'

const { addLocalDays, localDate, weekdayOf, weekStartMonday, weekEndSunday } = await import('@opc/core')
const { defaults } = await import('@opc/config')
const { previewPlan, startPlan, pausePlan, cancelPlan, previewPlanCancel, loadPlans } = await import('@/server/plans')

const tz = 'America/New_York'
const today = localDate(new Date(), tz)
/** The first `weekday` on or after `from`. */
function onOrAfter(from: string, weekday: number) {
  let d = from
  while (weekdayOf(d) !== weekday) d = addLocalDays(d, 1)
  return d
}
// A Wednesday at least 3 days out, and "now" the Tuesday before it at noon.
const wed = onOrAfter(addLocalDays(today, 3), 3)
const tue = addLocalDays(wed, -1)
const monday = weekStartMonday(wed)
const sunday = weekEndSunday(wed)

const mwf = (dogs: string[], time = '10:00') => [1, 3, 5].map((weekday) => ({ service: 'walk30' as const, weekday, startLocalTime: time, dogIds: dogs }))
// Each started plan takes its own time of day, so the test walkers never run out.
let slot = 0
const nextTime = () => {
  const m = 7 * 60 + 30 * slot++
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`
}

let now: Date
let restoreHolidays: () => Promise<void>
beforeAll(async () => {
  restoreHolidays = await clearHolidays()
  for (let i = 0; i < 4; i++) await freeWalker()
  now = await at(tue, '12:00')
})
afterAll(async () => {
  await restoreHolidays()
  await retireWalkers()
})

async function planOwner(card = '4242424242424242') {
  const o = await readyOwner()
  await saveCard(o, card)
  return o
}

async function started(o: Owner) {
  const r = await startPlan(o.session, { visits: mwf(o.dogs, nextTime()), startDate: wed }, now)
  if (!r.ok) throw new Error(r.message)
  return r
}

describe('plan builder', () => {
  it('refuses fewer than 2 weekly slots', async () => {
    const o = await planOwner()
    const one = [{ service: 'walk30', weekday: 1, startLocalTime: '10:00', dogIds: o.dogs }]
    const p = await previewPlan(o.session, { visits: one, startDate: wed }, now)
    expect(p).toMatchObject({ ok: false, message: 'A plan needs 2 or more visits a week.' })
    const s = await startPlan(o.session, { visits: one, startDate: wed }, now)
    expect(s).toMatchObject({ ok: false, message: 'A plan needs 2 or more visits a week.' })
    const twice = [one[0], one[0]]
    expect(await startPlan(o.session, { visits: twice, startDate: wed }, now)).toMatchObject({ ok: false, message: 'Two visits share the same day and time' })
    expect((await q(`select count(*)::int n from public.plans where household_id = $1`, [o.household]))[0].n).toBe(0)
  })

  it('previews the first partial week, the weekly price and the minimum term', async () => {
    const o = await planOwner()
    const p = await previewPlan(o.session, { visits: mwf(o.dogs), startDate: wed }, now)
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const price = defaults.prices.walk30.recurring
    expect(p.data.firstWeek).toMatchObject({ from: wed, to: sunday, totalCents: 2 * price })
    expect(p.data.firstWeek.visits.map((v) => localDate(new Date(v.start), tz))).toEqual([wed, addLocalDays(wed, 2)])
    expect(p.data.weeklyCents).toBe(3 * price)
    expect(p.data.minEndOn).toBe(addLocalDays(wed, 27))
    expect(p.data.conflicts).toEqual([])
  })

  it('charges the first partial week for a mid-week start, then creates the plan, visits and shifts', async () => {
    const o = await planOwner()
    const r = await started(o)
    const price = defaults.prices.walk30.recurring
    expect(r).toMatchObject({ ok: true, chargedCents: 2 * price, creditCents: 0 })
    const plan = (await q(`select status, to_char(paid_through, 'YYYY-MM-DD') pt, started_at, min_end_at from public.plans where id = $1`, [r.planId]))[0]
    expect(plan.status).toBe('active')
    expect(plan.pt).toBe(sunday)
    expect(new Date(plan.started_at).toISOString()).toBe((await at(wed, '00:00')).toISOString())
    expect(new Date(plan.min_end_at).toISOString()).toBe((await at(addLocalDays(wed, 28), '00:00')).toISOString())
    expect((await q(`select count(*)::int n from public.plan_visits where plan_id = $1`, [r.planId]))[0].n).toBe(3)
    const order = (await q(`select kind, amount_cents, plan_id, status, to_char(period_start, 'YYYY-MM-DD') ps from public.orders where id = $1`, [r.orderId]))[0]
    expect(order).toMatchObject({ kind: 'plan_week', amount_cents: 2 * price, plan_id: r.planId, status: 'paid', ps: monday })
    const shifts = await q(`select tier, state, plan_visit_id, scheduled_start from public.shifts where order_id = $1 order by scheduled_start`, [r.orderId])
    expect(shifts).toHaveLength(2)
    expect(shifts.every((s) => s.tier === 'recurring' && s.state === 'open' && s.plan_visit_id)).toBe(true)
    expect(localDate(new Date(shifts[0].scheduled_start), tz)).toBe(wed)
    const lines = await q(`select description, amount_cents, shift_id from public.order_lines where order_id = $1`, [r.orderId])
    expect(lines).toHaveLength(2)
    expect(lines.every((l) => l.amount_cents === price && l.shift_id && /: 30-minute walk$/.test(l.description))).toBe(true)
  })

  it('a declined first charge creates no plan and no shifts', async () => {
    const o = await planOwner('4000000000000341')
    const r = await startPlan(o.session, { visits: mwf(o.dogs), startDate: wed }, now)
    expect(r).toMatchObject({ ok: false, code: 'PAYMENT_FAILED', message: 'Your card was declined.' })
    expect((await q(`select count(*)::int n from public.plans where household_id = $1`, [o.household]))[0].n).toBe(0)
    expect((await q(`select count(*)::int n from public.shifts where household_id = $1`, [o.household]))[0].n).toBe(0)
  })

  it('refuses a second live plan', async () => {
    const o = await planOwner()
    await started(o)
    const again = await startPlan(o.session, { visits: mwf(o.dogs), startDate: wed }, now)
    expect(again).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
  })
})

describe('pause and cancel (P-07) across the 4-week minimum', () => {
  it('cancelling inside the minimum ends the plan at the minimum', async () => {
    const o = await planOwner()
    const r = await started(o)
    const pv = await previewPlanCancel(o.session, { planId: r.planId }, now)
    expect(pv.ok && pv.data.heldByMinimum).toBe(true)
    const c = await cancelPlan(o.session, { planId: r.planId }, now)
    expect(c.ok).toBe(true)
    const p = (await q(`select status, ends_at from public.plans where id = $1`, [r.planId]))[0]
    expect(p.status).toBe('cancelling')
    expect(new Date(p.ends_at).toISOString()).toBe((await at(addLocalDays(wed, 28), '00:00')).toISOString())
    // Weeks 2 to 4 (Mon, Wed, Fri) and the Monday of week 5 come before the minimum ends on the Wednesday.
    if (c.ok) expect(c.data.remainingBilledVisits).toBe(10)
    const mail = await q(`select data from public.notification_outbox where kind = 'plan_cancelling' and user_id = $1`, [o.id])
    expect(mail).toHaveLength(1)
    expect(await cancelPlan(o.session, { planId: r.planId }, now)).toMatchObject({ ok: false, message: 'This plan is already ending.' })
  })

  it('cancelling after the minimum ends the plan when the paid week ends', async () => {
    const o = await planOwner()
    const r = await started(o)
    // Five weeks later: the minimum has passed and the plan is paid through the Sunday after "later".
    const later = await at(addLocalDays(tue, 35), '12:00')
    const paidThrough = addLocalDays(sunday, 35)
    await q(`update public.plans set paid_through = $2 where id = $1`, [r.planId, paidThrough])
    const c = await cancelPlan(o.session, { planId: r.planId }, later)
    expect(c.ok).toBe(true)
    if (!c.ok) return
    expect(c.data.heldByMinimum).toBe(false)
    expect(c.data.inMinimumTerm).toBe(false)
    expect(c.data.remainingBilledVisits).toBe(0)
    expect(c.data.endsAt.toISOString()).toBe((await at(addLocalDays(paidThrough, 1), '00:00')).toISOString())
  })

  it('pausing inside the minimum moves the minimum later by the pause', async () => {
    const o = await planOwner()
    const r = await started(o)
    const p = await pausePlan(o.session, { planId: r.planId, weeks: 2 })
    expect(p.ok).toBe(true)
    if (!p.ok) return
    expect(p.data.pauseFrom).toBe(addLocalDays(sunday, 1))
    expect(p.data.resumeOn).toBe(addLocalDays(sunday, 15))
    expect(p.data.minEndMoved).toBe(true)
    const row = (await q(`select status, paused_reason, paused_until, min_end_at from public.plans where id = $1`, [r.planId]))[0]
    expect(row).toMatchObject({ status: 'paused', paused_reason: 'owner' })
    expect(new Date(row.min_end_at).toISOString()).toBe((await at(addLocalDays(wed, 42), '00:00')).toISOString())
    expect(new Date(row.paused_until).toISOString()).toBe((await at(addLocalDays(sunday, 15), '00:00')).toISOString())
    expect(await pausePlan(o.session, { planId: r.planId, weeks: 1 })).toMatchObject({ ok: false, message: 'This plan is already paused.' })
  })

  it('pausing after the minimum leaves the minimum alone, and pauses are 1 to 4 weeks', async () => {
    const o = await planOwner()
    const r = await started(o)
    await q(`update public.plans set paid_through = $2 where id = $1`, [r.planId, addLocalDays(sunday, 35)])
    expect(await pausePlan(o.session, { planId: r.planId, weeks: 5 })).toMatchObject({ ok: false })
    const p = await pausePlan(o.session, { planId: r.planId, weeks: 4 })
    expect(p.ok && p.data.minEndMoved).toBe(false)
    const row = (await q(`select min_end_at from public.plans where id = $1`, [r.planId]))[0]
    expect(new Date(row.min_end_at).toISOString()).toBe((await at(addLocalDays(wed, 28), '00:00')).toISOString())
  })

  it('another owner cannot pause or cancel the plan', async () => {
    const o = await planOwner()
    const r = await started(o)
    const stranger = await readyOwner()
    expect(await pausePlan(stranger.session, { planId: r.planId, weeks: 1 })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await cancelPlan(stranger.session, { planId: r.planId }, now)).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })

  it('the plans page shows the visits, the next charge and the minimum', async () => {
    const o = await planOwner()
    await started(o)
    const plans = await loadPlans(o.session, now)
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ status: 'active', minEndOn: addLocalDays(wed, 27), nextChargeOn: sunday, weeklyCents: 3 * defaults.prices.walk30.recurring })
    expect(plans[0]!.visits).toHaveLength(3)
    expect(plans[0]!.upcoming).toHaveLength(2)
  })
})
