import { describe, expect, it } from 'vitest'
import { at, newAdmin, one, payableWalker, q, readyOwner, seedWalks, signIn, stripe } from './fixtures'

// L10 Payout: the Monday job pays a seeded week and it reconciles to the cent (walk lines less deductions
// equal each payout, and each payout equals its Stripe transfer); running it again does not pay twice.

const { addLocalDays, localDate, weekStartMonday } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { runPayouts, buildDuePayouts } = await import('@/lib/payouts')
const { withUser } = await import('@/lib/db')

describe('L10 payout', () => {
  it('pays a seeded week once, reconciled to the cent', async () => {
    const cfg = await getConfig()
    expect(cfg.payouts.weekday).toBe(1)
    const thisMonday = weekStartMonday(localDate(new Date(), cfg.timezone))
    const period = addLocalDays(thisMonday, -7)
    const owner = await readyOwner({ dogs: 2 })
    const admin = await newAdmin()
    const a = await payableWalker('Ava')
    const b = await payableWalker('Bo')
    await seedWalks(owner, [
      { walker: a.w, day: period, time: '09:00' },
      { walker: a.w, day: addLocalDays(period, 2), time: '10:00', service: 'walk60', rate: 2600 },
      { walker: a.w, day: addLocalDays(period, 6), time: '16:00', rate: 3000, dogs: 2 },
      { walker: b.w, day: addLocalDays(period, 1), time: '11:00', rate: 2200 },
      { walker: b.w, day: addLocalDays(period, 4), time: '12:00', rate: 2400 },
    ])
    // This week's walk belongs to next Monday's payout.
    await seedWalks(owner, [{ walker: a.w, day: thisMonday, time: '08:00' }])
    // A late release in the week, as release_shift writes it.
    await q(`insert into public.deductions (walker_id, amount_cents, reason, created_at) values ($1, 1000, 'late_cancel', $2)`, [b.w, at(addLocalDays(period, 3), '15:00')])

    // Before 09:00 on Monday nothing is built.
    expect(await buildDuePayouts(at(thisMonday, '08:59'), cfg)).toBeNull()
    const monday10 = at(thisMonday, '10:00')
    const first = await runPayouts(monday10, cfg)
    expect(first.built).toMatchObject({ periodStart: period })
    expect(first.paid).toBe(0)

    signIn(admin)
    expect(await withUser(admin, async (c) => (await c.query(`select public.admin_approve_payouts($1) r`, [period])).rows[0].r)).toMatchObject({ ok: true })
    const second = await runPayouts(monday10, cfg)
    expect(second.paid).toBeGreaterThanOrEqual(2)

    for (const x of [a, b]) {
      const p = await one(`select id, status, gross_cents, deduction_cents, net_cents, stripe_transfer_id from public.payouts where walker_id = $1 and period_start = $2`, [x.w, period])
      expect(p.status).toBe('paid')
      const lines = await one(
        `select coalesce(sum(pay_cents), 0)::int pay, count(*)::int n from public.payout_lines where payout_id = $1 and kind in ('shift', 'cancellation_pay')`,
        [p.id],
      )
      const expectedGross = (await one(`select coalesce(sum(locked_pay_cents), 0)::int g from public.shifts where walker_id = $1 and scheduled_start >= $2 and scheduled_start < $3`, [x.w, at(period, '00:00'), at(thisMonday, '00:00')])).g
      const ded = (await one(`select coalesce(sum(amount_cents), 0)::int d from public.deductions where walker_id = $1 and payout_id = $2`, [x.w, p.id])).d
      expect(lines.pay).toBe(expectedGross)
      expect(p.gross_cents).toBe(expectedGross)
      expect(p.deduction_cents).toBe(ded)
      expect(p.net_cents).toBe(expectedGross - ded)
      const transfers = [...stripe().transfers.values()].filter((t) => t.destination === x.acct)
      expect(transfers).toEqual([expect.objectContaining({ amount: p.net_cents, group: `payout_${p.id}` })])
      expect(p.stripe_transfer_id).toBe(transfers[0]!.id)
    }
    expect((await one(`select deduction_cents from public.payouts where walker_id = $1 and period_start = $2`, [b.w, period])).deduction_cents).toBe(1000)
    // The walk from this week is not in last week's payout.
    expect((await one(`select count(*)::int n from public.payout_lines where walker_id = $1 and payout_id is null`, [a.w])).n).toBe(1)

    // Running the job again, and later the same day, pays nothing more.
    const third = await runPayouts(monday10, cfg)
    const fourth = await runPayouts(at(thisMonday, '17:00'), cfg)
    expect(third.paid + fourth.paid).toBe(0)
    for (const x of [a, b]) expect([...stripe().transfers.values()].filter((t) => t.destination === x.acct)).toHaveLength(1)
    expect((await one(`select count(*)::int n from public.payouts where period_start = $1`, [period])).n).toBe(2)
  })
})
