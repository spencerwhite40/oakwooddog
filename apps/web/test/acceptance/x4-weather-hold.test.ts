import { beforeAll, describe, expect, it } from 'vitest'
import { at, balance, call, claimAs, dayFromToday, newAdmin, newWalker, one, q, readyOwner, saveCard, shiftAt, signIn, stripe } from './fixtures'

// Scenario: a weather hold (G3, E9). An admin declares a hold from the admin action; every walk inside it is
// cancelled with no fee, no walker penalty and no strike, and each owner is credited in full. A walk that lands
// inside the hold later is caught by the cron sweep. Walks outside it are untouched. An owner may then take the
// credit back to the card, once.

const { getConfig } = await import('@/lib/config')
const { bookOneOff } = await import('@/server/booking')
const { declareWeatherHold } = await import('@/server/adminWeatherActions')
const { chooseHoldOption } = await import('@/server/weatherHolds')
const sweepRoute = await import('@/app/api/cron/weather/route')

const penalties = (walker: string) =>
  one(`select (select count(*)::int from public.strikes where walker_id = $1) strikes, (select count(*)::int from public.deductions where walker_id = $1) deductions`, [walker])

beforeAll(async () => {
  await q(`delete from public.holidays`)
  for (let i = 0; i < 4; i++) await newWalker()
})

describe('weather hold', () => {
  it('cancels and credits every walk in the hold, with no fee or penalty', async () => {
    const cfg = await getConfig()
    const day = dayFromToday(3)
    const a = await readyOwner({ first: 'Ada' })
    const b = await readyOwner({ first: 'Ben' })
    await saveCard(a)
    const paid = await bookOneOff(a.session, { service: 'walk30', dogIds: a.dogs, start: at(day, '10:00').toISOString(), useCredit: false })
    if (!paid.ok) throw new Error(paid.message)
    const open = await shiftAt(a.household, a.dogs, at(day, '14:00'))
    const claimed = await shiftAt(b.household, b.dogs, at(day, '12:00'))
    const w = await newWalker()
    expect(await claimAs(w, claimed)).toMatchObject({ ok: true })
    const outside = await shiftAt(b.household, b.dogs, at(day, '21:00'))
    const inHold = [paid.shiftId, open, claimed]
    const prices = Object.fromEntries((await q(`select id, customer_price_cents p from public.shifts where id = any($1)`, [inHold])).map((r) => [r.id, r.p]))
    const before = { a: await balance(a.household), b: await balance(b.household) }

    // Only an admin can declare one, and it needs a reason.
    signIn(a.id)
    await expect(declareWeatherHold({ starts: `${day}T06:00`, ends: `${day}T20:00`, reason: 'Ice storm warning' })).rejects.toThrow()
    signIn(await newAdmin())
    expect(await declareWeatherHold({ starts: `${day}T06:00`, ends: `${day}T20:00`, reason: '' })).toMatchObject({ ok: false })
    const r = await declareWeatherHold({ starts: `${day}T06:00`, ends: `${day}T20:00`, reason: 'Ice storm warning' })
    if (!r.ok) throw new Error(r.message)
    expect(r.data!.cancelled).toBe(3)
    expect(r.data!.creditedCents).toBe(inHold.reduce((t, id) => t + prices[id], 0))

    for (const id of inHold) {
      expect(await one(`select state, cancel_reason, cancel_fee_cents, cancel_credit_cents, weather_hold_id is not null held from public.shifts where id = $1`, [id])).toEqual({
        state: 'cancelled',
        cancel_reason: 'weather_hold',
        cancel_fee_cents: 0,
        cancel_credit_cents: prices[id],
        held: true,
      })
      expect(await one(`select reason::text, delta_cents from public.credit_ledger where shift_id = $1`, [id])).toEqual({ reason: 'weather_hold', delta_cents: prices[id] })
    }
    expect((await balance(a.household)) - before.a).toBe(prices[paid.shiftId] + prices[open])
    expect((await balance(b.household)) - before.b).toBe(prices[claimed])
    expect(await penalties(w)).toEqual({ strikes: 0, deductions: 0 })
    expect(await one(`select count(*)::int n from public.payout_lines where shift_id = $1`, [claimed])).toEqual({ n: 0 })
    expect((await one(`select state from public.shifts where id = $1`, [outside])).state).toBe('open')

    // A walk that lands inside the hold afterwards is cancelled by the sweep, once.
    const late = await shiftAt(b.household, b.dogs, at(day, '16:00'))
    const sweep = await call(sweepRoute.POST, { token: process.env.CRON_SECRET!, method: 'POST' })
    expect(sweep.json).toMatchObject({ ok: true, result: { cancelled: 1 } })
    expect((await one(`select state, cancel_reason from public.shifts where id = $1`, [late]))).toEqual({ state: 'cancelled', cancel_reason: 'weather_hold' })
    expect((await call(sweepRoute.POST, { token: process.env.CRON_SECRET!, method: 'POST' })).json).toMatchObject({ result: { cancelled: 0 } })

    // The owner who paid by card can take that walk's credit back to the card, once.
    const choice = await chooseHoldOption(a.session, { shiftId: paid.shiftId, choice: 'refund' }, cfg)
    expect(choice).toEqual({ ok: true, choice: 'refund', refundCents: prices[paid.shiftId], newShiftId: null })
    const order = await one(`select status, stripe_payment_intent_id pi from public.orders where id = (select order_id from public.shifts where id = $1)`, [paid.shiftId])
    expect(order.status).toBe('refunded')
    expect(stripe().intents.get(order.pi)!.refunded).toBe(prices[paid.shiftId])
    expect(await chooseHoldOption(a.session, { shiftId: paid.shiftId, choice: 'refund' }, cfg)).toMatchObject({ ok: false, code: 'ALREADY_CHOSEN' })
    expect((await balance(a.household)) - before.a).toBe(prices[open])
  })
})
