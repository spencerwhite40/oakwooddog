import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, balance, freeWalker, grantCredit, noWalkers, q, readyOwner, retireWalkers, saveCard, stripe, type Owner } from './payments.fixtures'
import { rpc } from '../../../packages/db/test/helpers'

// WP-3.15: owner cancels (P-02, E2, E9, E10) and reschedules (P-03, E11).

const { addLocalDays, localDate, addHours, walkerCancelBonus } = await import('@opc/core')
const { defaults } = await import('@opc/config')
const { bookOneOff } = await import('@/server/booking')
const { cancelWalk, cancelPreviews, rescheduleTimes, rescheduleWalk, quoteReschedule } = await import('@/server/walkChanges')

const price = defaults.prices.walk30.oneOff
const today = localDate(new Date(), 'America/New_York')
// Days well ahead with no holiday, so moving "now" never adds a surcharge by accident.
let day = addLocalDays(today, 12)

let owner: Owner
let walker: string
beforeAll(async () => {
  await q(`delete from public.holidays where date between $1 and $2`, [today, addLocalDays(today, 40)])
  for (let i = 0; i < 3; i++) walker = await freeWalker()
  owner = await readyOwner()
  await saveCard(owner)
})
afterAll(retireWalkers)

let slot = 0
/** Books a 30-minute walk paid by card, at a fresh time each call so walks never overlap. */
async function booked(o = owner, opts: { claim?: boolean } = {}) {
  const hh = 8 + (slot % 10)
  if (slot > 0 && slot % 10 === 0) day = addLocalDays(day, 1)
  slot++
  const start = await at(day, `${String(hh).padStart(2, '0')}:00`)
  const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: false })
  if (!r.ok) throw new Error(r.message)
  if (opts.claim) {
    const c = await rpc(walker, 'claim_shift', [r.shiftId, 'board'])
    if (!c.ok) throw new Error(c.message)
  }
  return { shiftId: r.shiftId, orderId: r.orderId, start }
}
const hoursBefore = (start: Date, h: number) => addHours(start, -h)
const outbox = async (user: string, kind: string) => (await q(`select data from public.notification_outbox where user_id = $1 and kind = $2`, [user, kind])).map((r) => r.data)

describe('P-02 cancel tiers (E2)', () => {
  it('is free at 25 hours and the full price comes back as credit by default', async () => {
    const w = await booked()
    const before = await balance(owner.household)
    const r = await cancelWalk(owner.session, { shiftId: w.shiftId }, hoursBefore(w.start, 25))
    expect(r).toMatchObject({ ok: true, feeCents: 0, toCreditCents: price, toCardCents: 0, walkerBonusCents: 0 })
    expect(await balance(owner.household)).toBe(before + price)
    const sh = (await q(`select state, cancelled_by, cancel_fee_cents, cancel_credit_cents from public.shifts where id = $1`, [w.shiftId]))[0]
    expect(sh).toMatchObject({ state: 'cancelled', cancelled_by: 'owner', cancel_fee_cents: 0, cancel_credit_cents: price })
    const ledger = await q(`select delta_cents, reason from public.credit_ledger where shift_id = $1`, [w.shiftId])
    expect(ledger).toEqual([{ delta_cents: price, reason: 'owner_cancel_remainder' }])
    expect(await outbox(owner.id, 'walk_cancelled')).toEqual([{ shift_id: w.shiftId, amount_cents: price }])
    expect(await outbox(owner.id, 'cancel_fee_charged')).toEqual([])
  })

  it('keeps 50% at 20 hours and can refund the rest to the card', async () => {
    const w = await booked()
    const before = await balance(owner.household)
    const refundsBefore = stripe().events.filter((e) => e.type === 'charge.refunded').length
    const r = await cancelWalk(owner.session, { shiftId: w.shiftId, choice: 'card' }, hoursBefore(w.start, 20))
    const half = Math.round(price / 2)
    expect(r).toMatchObject({ ok: true, feeCents: half, toCardCents: price - half, toCreditCents: 0, refundFailed: false })
    expect(await balance(owner.household)).toBe(before)
    const ledger = await q(`select delta_cents, reason from public.credit_ledger where shift_id = $1 order by created_at, id`, [w.shiftId])
    expect(ledger.map((l) => l.reason).sort()).toEqual(['owner_cancel_remainder', 'refunded_to_card'])
    expect(ledger.reduce((s, l) => s + l.delta_cents, 0)).toBe(0)
    const refunds = await q(`select amount_cents, stripe_refund_id from public.refunds where order_id = $1`, [w.orderId])
    expect(refunds).toHaveLength(1)
    expect(refunds[0].amount_cents).toBe(price - half)
    expect(stripe().events.filter((e) => e.type === 'charge.refunded').length).toBe(refundsBefore + 1)
    expect((await q(`select status from public.orders where id = $1`, [w.orderId]))[0].status).toBe('partially_refunded')
    expect(await outbox(owner.id, 'cancel_fee_charged')).toContainEqual({ shift_id: w.shiftId, amount_cents: half })
  })

  it('keeps 75% at 8 hours', async () => {
    const w = await booked()
    const r = await cancelWalk(owner.session, { shiftId: w.shiftId }, hoursBefore(w.start, 8))
    const fee = Math.round(price * 0.75)
    expect(r).toMatchObject({ ok: true, feeCents: fee, toCreditCents: price - fee })
  })

  it('refuses a fee the owner did not see, with fresh figures', async () => {
    const w = await booked()
    const r = await cancelWalk(owner.session, { shiftId: w.shiftId, expectedFeeCents: 0 }, hoursBefore(w.start, 20))
    expect(r).toMatchObject({ ok: false, code: 'FEE_CHANGED' })
    if (!r.ok) expect(r.preview?.feeCents).toBe(Math.round(price / 2))
    expect((await q(`select state from public.shifts where id = $1`, [w.shiftId]))[0].state).toBe('open')
  })

  it('never returns more than was paid, and credit-paid parts stay credit', async () => {
    const o = await readyOwner()
    await saveCard(o)
    await grantCredit(o.household, price)
    const start = await at(addLocalDays(day, 3), '09:00')
    const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: true })
    expect(b.ok).toBe(true)
    if (!b.ok) return
    expect(await balance(o.household)).toBe(0)
    const r = await cancelWalk(o.session, { shiftId: b.shiftId, choice: 'card' }, hoursBefore(start, 30))
    expect(r).toMatchObject({ ok: true, feeCents: 0, toCardCents: 0, toCreditCents: price })
    expect(await balance(o.household)).toBe(price)
    expect(await q(`select 1 from public.refunds where order_id = $1`, [b.orderId])).toHaveLength(0)
  })

  it('shows the same figures in the preview as the cancel uses', async () => {
    const w = await booked()
    const p = await cancelPreviews(owner.session, [w.shiftId], hoursBefore(w.start, 10))
    expect(p[w.shiftId]).toMatchObject({ feeCents: Math.round(price * 0.75), pct: 75, band: 'very_late', cardAvailableCents: price - Math.round(price * 0.75) })
  })

  it('cannot touch another household’s walk', async () => {
    const w = await booked()
    const other = await readyOwner()
    const r = await cancelWalk(other.session, { shiftId: w.shiftId }, hoursBefore(w.start, 30))
    expect(r).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await cancelPreviews(other.session, [w.shiftId], hoursBefore(w.start, 30))).toEqual({})
  })
})

describe('P-02 on a claimed walk (E10)', () => {
  it('tells the walker and pays the cancellation bonus only when a fee is kept', async () => {
    const late = await booked(owner, { claim: true })
    const r = await cancelWalk(owner.session, { shiftId: late.shiftId }, hoursBefore(late.start, 20))
    const fee = Math.round(price / 2)
    const bonus = walkerCancelBonus(fee, defaults)
    expect(bonus).toBeGreaterThan(0)
    expect(r).toMatchObject({ ok: true, feeCents: fee, walkerBonusCents: bonus })
    const lines = await q(`select pay_cents, kind from public.payout_lines where shift_id = $1`, [late.shiftId])
    expect(lines).toEqual([{ pay_cents: bonus, kind: 'cancellation_pay' }])
    expect(await outbox(walker, 'shift_cancelled_by_owner')).toContainEqual({ shift_id: late.shiftId })
    expect(await outbox(walker, 'cancellation_pay')).toContainEqual({ shift_id: late.shiftId, amount_cents: bonus })
    const t = (await q(`select closes_at <= now() as closed from public.chat_threads where shift_id = $1`, [late.shiftId]))[0]
    expect(t.closed).toBe(true)

    const early = await booked(owner, { claim: true })
    const free = await cancelWalk(owner.session, { shiftId: early.shiftId }, hoursBefore(early.start, 30))
    expect(free).toMatchObject({ ok: true, feeCents: 0, walkerBonusCents: 0 })
    expect(await q(`select 1 from public.payout_lines where shift_id = $1`, [early.shiftId])).toHaveLength(0)
    expect(await outbox(walker, 'shift_cancelled_by_owner')).toContainEqual({ shift_id: early.shiftId })
  })

  it('cannot cancel a walk that has started', async () => {
    const w = await booked(owner, { claim: true })
    const r = await cancelWalk(owner.session, { shiftId: w.shiftId }, addHours(w.start, 1))
    expect(r).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
  })
})

describe('P-03 reschedule (E11)', () => {
  it('offers only times the booking guard can cover', async () => {
    const w = await booked()
    const target = addLocalDays(day, 5)
    const r = await rescheduleTimes(owner.session, { shiftId: w.shiftId, date: target }, hoursBefore(w.start, 48))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.slots.some((s) => s.available)).toBe(true)
    const restore = await noWalkers()
    try {
      const none = await rescheduleTimes(owner.session, { shiftId: w.shiftId, date: target }, hoursBefore(w.start, 48))
      expect(none.ok && none.data.slots.every((s) => !s.available)).toBe(true)
      const moved = await rescheduleWalk(owner.session, { shiftId: w.shiftId, start: (await at(target, '10:00')).toISOString() }, hoursBefore(w.start, 48))
      expect(moved).toMatchObject({ ok: false, code: 'no_walker_available' })
    } finally {
      await restore()
    }
    expect((await q(`select scheduled_start from public.shifts where id = $1`, [w.shiftId]))[0].scheduled_start.getTime()).toBe(w.start.getTime())
  })

  it('releases the walker with no penalty, tells them, and re-posts the walk', async () => {
    const w = await booked(owner, { claim: true })
    const strikes = (await q(`select count(*)::int n from public.strikes where walker_id = $1`, [walker]))[0].n
    const to = await at(addLocalDays(day, 6), '11:00')
    const r = await rescheduleWalk(owner.session, { shiftId: w.shiftId, start: to.toISOString() }, hoursBefore(w.start, 48))
    expect(r).toMatchObject({ ok: true, feeCents: 0, differenceCents: 0, releasedWalker: true })
    const sh = (await q(`select state, walker_id, scheduled_start, posted_pay_cents, customer_price_cents from public.shifts where id = $1`, [w.shiftId]))[0]
    expect(sh).toMatchObject({ state: 'open', walker_id: null, customer_price_cents: price })
    expect(sh.scheduled_start.getTime()).toBe(to.getTime())
    expect(sh.posted_pay_cents).toBeGreaterThan(0)
    expect((await q(`select count(*)::int n from public.strikes where walker_id = $1`, [walker]))[0].n).toBe(strikes)
    expect(await outbox(walker, 'shift_released_no_penalty')).toContainEqual({ shift_id: w.shiftId, reason: 'rescheduled' })
    expect(await outbox(owner.id, 'walk_rescheduled')).toContainEqual({ shift_id: w.shiftId })
    const ev = await q(`select event from public.shift_events where shift_id = $1 order by id`, [w.shiftId])
    expect(ev.map((e) => e.event)).toEqual(expect.arrayContaining(['released_no_penalty', 'rescheduled']))
  })

  it('charges the 50% fee inside 24 hours and shows it before confirming', async () => {
    const w = await booked(owner, { claim: true })
    const to = await at(addLocalDays(day, 7), '12:00')
    const now = hoursBefore(w.start, 20)
    const quote = await quoteReschedule(owner.session, { shiftId: w.shiftId, start: to.toISOString() }, now)
    const fee = Math.round(price / 2)
    expect(quote).toMatchObject({ ok: true, data: { free: false, feeCents: fee, differenceCents: fee } })
    const wrong = await rescheduleWalk(owner.session, { shiftId: w.shiftId, start: to.toISOString(), expectedDifferenceCents: 0 }, now)
    expect(wrong).toMatchObject({ ok: false, code: 'PRICE_CHANGED' })
    const r = await rescheduleWalk(owner.session, { shiftId: w.shiftId, start: to.toISOString(), expectedDifferenceCents: fee }, now)
    expect(r).toMatchObject({ ok: true, feeCents: fee, chargedCents: fee, releasedWalker: true })
    const orders = await q(`select kind, amount_cents, status from public.orders where household_id = $1 and kind = 'fee'`, [owner.household])
    expect(orders).toContainEqual({ kind: 'fee', amount_cents: fee, status: 'paid' })
    expect((await q(`select owner_fee_cents from public.shifts where id = $1`, [w.shiftId]))[0].owner_fee_cents).toBe(fee)
    // A kept fee on a claimed walk pays the walker the same bonus as a late cancel.
    expect(await q(`select pay_cents from public.payout_lines where shift_id = $1 and kind = 'cancellation_pay'`, [w.shiftId])).toEqual([{ pay_cents: walkerCancelBonus(fee, defaults) }])
  })

  it('returns a lower price as credit', async () => {
    const w = await booked()
    // Moving off a same-day booking drops its surcharge.
    await q(`update public.shifts set same_day = true, customer_price_cents = customer_price_cents + $2 where id = $1`, [w.shiftId, defaults.surcharges.sameDayCents])
    const before = await balance(owner.household)
    const to = await at(addLocalDays(day, 8), '13:00')
    const r = await rescheduleWalk(owner.session, { shiftId: w.shiftId, start: to.toISOString() }, hoursBefore(w.start, 48))
    expect(r).toMatchObject({ ok: true, differenceCents: -defaults.surcharges.sameDayCents, creditCents: defaults.surcharges.sameDayCents })
    expect(await balance(owner.household)).toBe(before + defaults.surcharges.sameDayCents)
    expect((await q(`select reason from public.credit_ledger where shift_id = $1`, [w.shiftId]))[0].reason).toBe('reschedule_difference')
  })

  it('leaves the walk alone when the fee charge fails', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const start = await at(addLocalDays(day, 9), '10:00')
    const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: false })
    if (!b.ok) throw new Error(b.message)
    await saveCard(o, '4000000000000341')
    const to = await at(addLocalDays(day, 9), '15:00')
    const r = await rescheduleWalk(o.session, { shiftId: b.shiftId, start: to.toISOString() }, hoursBefore(start, 10))
    expect(r).toMatchObject({ ok: false })
    expect((await q(`select scheduled_start from public.shifts where id = $1`, [b.shiftId]))[0].scheduled_start.getTime()).toBe(start.getTime())
  })
})
