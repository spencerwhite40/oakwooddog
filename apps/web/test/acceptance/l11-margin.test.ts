import { describe, expect, it } from 'vitest'
import { at, claimAs, newAdmin, newWalker, one, q, readyOwner, seedWalks, shiftAt, walkThrough } from './fixtures'

// L11 Margin: the average take per walker-hour on a seeded week is reported, and no shift is under $5 an hour,
// including a heavily discounted walk posted at the top of the ramp, where the pay engine's hard floor holds.

const { addLocalDays, localDate, weekStartMonday } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { loadMargin } = await import('@/server/adminReportsData')
const { runPayJob } = await import('@/lib/walkerJobs')

describe('L11 margin', () => {
  it('reports average take per walker-hour and keeps every shift at or above the floor', async () => {
    const cfg = await getConfig()
    expect(cfg.pay.hardTakeFloorCentsPerHr).toBe(500)
    const week = addLocalDays(weekStartMonday(localDate(new Date(), cfg.timezone)), -7)
    const owner = await readyOwner({ dogs: 2 })
    const admin = await newAdmin()
    const a = await newWalker({ first: 'Ava' })
    const b = await newWalker({ first: 'Bo' })
    const ids = await seedWalks(owner, [
      { walker: a, day: week, time: '09:00' },
      { walker: a, day: addLocalDays(week, 1), time: '10:00', service: 'walk60', rate: 2600 },
      { walker: b, day: addLocalDays(week, 2), time: '11:00', rate: 3000, dogs: 2 },
      { walker: b, day: addLocalDays(week, 3), time: '12:00', rate: 2400 },
    ])

    // A walk sold at a deep discount and posted an hour out: the pay job lowers the rate to keep the floor.
    const start = new Date(Date.now() + 30 * 3_600_000)
    const cheap = await shiftAt(owner.household, owner.dogs.slice(0, 1), start, { customer_price_cents: 1500, posted_pay_cents: null, posted_rate_cents_per_hr: null })
    await runPayJob(new Date(start.getTime() - 3_600_000), cfg)
    const posted = await one(`select posted_rate_cents_per_hr rate, posted_pay_cents pay, take_floor_applied from public.shifts where id = $1`, [cheap])
    expect(posted.take_floor_applied).toBe(true)
    expect(((1500 - posted.pay) * 60) / 35).toBeGreaterThanOrEqual(500)
    expect((await claimAs(a, cheap)).ok).toBe(true)
    await walkThrough(cheap, a, owner.dogs.slice(0, 1))
    const day = addLocalDays(week, 4)
    await q(
      `update public.shifts set scheduled_start = $2, claimed_at = $2::timestamptz - interval '1 hour', arrived_at = $2, walk_started_at = $2,
         dropoff_at = $2::timestamptz + interval '35 minutes', completed_at = $2::timestamptz + interval '35 minutes' where id = $1`,
      [cheap, at(day, '14:00')],
    )
    ids.push(cheap)

    const m = await loadMargin(admin, { from: week, to: addLocalDays(week, 6) }, cfg)
    expect(m.shifts.map((s) => s.id).sort()).toEqual([...ids].sort())
    // The reported average is the week's take over its walker-hours.
    const rows = await q(`select customer_price_cents p, locked_pay_cents pay, walker_minutes m from public.shifts where id = any($1)`, [ids])
    const take = rows.reduce((t, r) => t + r.p - r.pay, 0)
    const minutes = rows.reduce((t, r) => t + r.m, 0)
    expect(m.total).toMatchObject({ shifts: 5, takeCents: take, takePerHourCents: Math.round((take * 60) / minutes) })
    expect(m.total.takePerHourCents).toBeGreaterThan(0)
    // No shift under $5 an hour.
    for (const s of m.shifts) {
      expect(s.takePerHourCents, s.id).toBeGreaterThanOrEqual(500)
      expect(s.belowFloor).toBe(false)
    }
    expect(m.belowFloor).toBe(0)
    console.info(`[L11] seeded week ${week}: average take ${m.total.takePerHourCents} cents per walker-hour over ${m.total.shifts} walks`)
  })
})
