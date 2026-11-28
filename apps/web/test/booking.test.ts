import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, balance, freeWalker, grantCredit, noWalkers, q, readyOwner, retireWalkers, saveCard, stripe, type Owner } from './payments.fixtures'

const { addLocalDays, localDate, quoteVisit, addHours } = await import('@opc/core')
const { defaults } = await import('@opc/config')
const { quoteBooking, bookOneOff, offeredTimes } = await import('@/server/booking')
const { linesTotal } = await import('@/components/booking/quoteLines')
const { withUser } = await import('@/lib/db')

// A weekday well ahead, so "now" can be moved freely without touching real time.
const today = localDate(new Date(), 'America/New_York')
let day = addLocalDays(today, 9)
const holiday = addLocalDays(today, 11)

async function startOn(date: string, time = '10:00') {
  return (await at(date, time)).toISOString()
}

let owner: Owner
let addedHoliday = false
beforeAll(async () => {
  for (let i = 0; i < 4; i++) await freeWalker()
  owner = await readyOwner()
  await saveCard(owner)
  addedHoliday = (await q(`insert into public.holidays (date, name) values ($1, 'Test holiday') on conflict do nothing returning date`, [holiday])).length > 0
  // Keep the regular day off the holiday.
  if (day === holiday) day = addLocalDays(day, 1)
})
afterAll(async () => {
  if (addedHoliday) await q(`delete from public.holidays where date = $1`, [holiday])
  await retireWalkers()
})

describe('quote (G-03)', () => {
  it('lines match quoteVisit line for line', async () => {
    const start = await startOn(day)
    const now = new Date()
    const r = await quoteBooking(owner.session, { service: 'walk30', dogIds: owner.dogs, start }, now)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const expected = quoteVisit(
      { service: 'walk30', tier: 'one_off', dogCount: 1, start: new Date(start), distanceMiles: 0.4, promotion: null, now, holidays: [] },
      defaults,
    )
    expect(expected.ok).toBe(true)
    if (!expected.ok) return
    expect(r.data.quote).toEqual(expected.data)
    expect(linesTotal(r.data.lines)).toBe(expected.data.customerPriceCents)
    expect(r.data.lines.map((l) => [l.label, l.cents])).toEqual([['30-minute walk', defaults.prices.walk30.oneOff]])
  })

  it('shows the same-day and holiday surcharges as their own lines', async () => {
    const start = await startOn(holiday)
    const now = addHours(new Date(start), -5)
    const r = await quoteBooking(owner.session, { service: 'walk30', dogIds: owner.dogs, start }, now)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const labels = r.data.lines.map((l) => l.label)
    expect(labels).toContain('Same-day booking')
    expect(labels).toContain('Holiday')
    expect(r.data.quote.customerPriceCents).toBe(defaults.prices.walk30.oneOff + defaults.surcharges.sameDayCents + defaults.surcharges.holidayCents)
    expect(linesTotal(r.data.lines)).toBe(r.data.quote.customerPriceCents)
  })
})

describe('readiness', () => {
  it('blocks a dog with fewer than 3 photos', async () => {
    const o = await readyOwner({ photos: 2 })
    const r = await quoteBooking(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(r).toMatchObject({ ok: false, code: 'INTAKE_INCOMPLETE' })
    if (!r.ok) expect(r.message).toMatch(/Add 3 photos of Biscuit/)
    const b = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(b.ok).toBe(false)
    expect((await q(`select count(*)::int n from public.orders where household_id = $1`, [o.household]))[0].n).toBe(0)
  })

  it('blocks a dog with no vaccine record, even when intake is done', async () => {
    const o = await readyOwner({ vaccine: false })
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(r).toMatchObject({ ok: false, code: 'INTAKE_INCOMPLETE', message: 'Biscuit needs a vaccine record before a walk.' })
    expect((await q(`select count(*)::int n from public.shifts where household_id = $1`, [o.household]))[0].n).toBe(0)
  })

  it('books the ready dog of a household whose other dog is not ready yet', async () => {
    const o = await readyOwner({ dogs: 2 })
    await q(`delete from public.dog_files where dog_id = $1 and kind = 'vaccine_record'`, [o.dogs[1]])
    const both = await quoteBooking(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(both).toMatchObject({ ok: false, code: 'INTAKE_INCOMPLETE' })
    const one = await quoteBooking(o.session, { service: 'walk30', dogIds: [o.dogs[0]], start: await startOn(day) })
    expect(one.ok).toBe(true)
  })

  it('blocks a household that has not finished intake', async () => {
    const o = await readyOwner({ intake: false })
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('INTAKE_INCOMPLETE')
  })

  it('ignores a completed_at the owner wrote without accepting the current terms', async () => {
    const o = await readyOwner({ intake: false })
    // Owners can write their own intake_progress row; marking it complete is not enough.
    await withUser(o.id, (c) =>
      c.query(`insert into public.intake_progress (household_id, step, completed_steps, completed_at) values ($1, 8, '{1,2,3,4,5,6,7,8}', now())`, [o.household]),
    )
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(r).toMatchObject({ ok: false, code: 'INTAKE_INCOMPLETE' })
    if (!r.ok) expect(r.message).toMatch(/Accept the current terms/)
    await q(`update public.intake_progress set agreements_accepted_at = now(), agreement_versions = '{"ownerTerms":0}' where household_id = $1`, [o.household])
    expect(await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })).toMatchObject({ ok: false, code: 'INTAKE_INCOMPLETE' })
  })

  it('refuses more than 2 dogs on one visit', async () => {
    const o = await readyOwner({ dogs: 3 })
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day) })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('TOO_MANY_DOGS')
  })
})

describe('offered times (G1)', () => {
  it('leaves past times out and marks times under 2 hours as too soon', async () => {
    const now = await at(day, '09:10')
    const r = await offeredTimes(owner.session, { service: 'walk30', dogIds: owner.dogs, date: day }, now)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.slots[0]!.value).toBe('09:30')
    const s1100 = r.data.slots.find((s) => s.value === '11:00')!
    const s1130 = r.data.slots.find((s) => s.value === '11:30')!
    expect(s1100.available).toBe(false)
    expect(s1100.reason).toMatch(/2 hours/)
    expect(s1130.available).toBe(true)
    expect(s1130.sameDay).toBe(true)
  })

  it('offers no time when no walker is free', async () => {
    const restore = await noWalkers()
    try {
      const r = await offeredTimes(owner.session, { service: 'walk30', dogIds: owner.dogs, date: day }, new Date())
      expect(r.ok && r.data.slots.every((s) => !s.available)).toBe(true)
    } finally {
      await restore()
    }
  })
})

describe('checkout (WP-2.7)', () => {
  it('charges the card, creates the paid order and one open shift', async () => {
    const start = await startOn(day, '13:00')
    const r = await bookOneOff(owner.session, { service: 'walk30', dogIds: owner.dogs, start, useCredit: true, note: 'Gate sticks a little' })
    expect(r).toMatchObject({ ok: true, chargedCents: 2800, creditCents: 0 })
    if (!r.ok) return
    const order = (await q(`select * from public.orders where id = $1`, [r.orderId]))[0]
    expect(order).toMatchObject({ status: 'paid', kind: 'one_off', amount_cents: 2800, card_cents: 2800 })
    expect(order.stripe_payment_intent_id).toMatch(/^pi_fake_/)
    const shifts = await q(`select * from public.shifts where order_id = $1`, [r.orderId])
    expect(shifts).toHaveLength(1)
    expect(shifts[0]).toMatchObject({ state: 'open', tier: 'one_off', customer_price_cents: 2800, owner_note: 'Gate sticks a little' })
    expect(shifts[0].posted_pay_cents).toBeGreaterThan(0)
    const lines = await q(`select description, amount_cents, shift_id from public.order_lines where order_id = $1`, [r.orderId])
    expect(lines).toEqual([{ description: '30-minute walk', amount_cents: 2800, shift_id: shifts[0].id }])
    const mail = await q(`select kind from public.notification_outbox where dedupe_key = $1`, [`receipt:${r.orderId}`])
    expect(mail).toEqual([{ kind: 'receipt' }])
  })

  it('a declined card shows the message and creates no shift, and the credit comes back', async () => {
    const o = await readyOwner()
    await saveCard(o, '4000000000000341')
    await grantCredit(o.household, 500)
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day, '14:00'), useCredit: true })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('PAYMENT_FAILED')
    expect(r.message).toBe('Your card was declined.')
    expect((await q(`select count(*)::int n from public.shifts where household_id = $1`, [o.household]))[0].n).toBe(0)
    const order = (await q(`select status, credit_applied_cents, failure_message from public.orders where household_id = $1`, [o.household]))[0]
    expect(order).toMatchObject({ status: 'failed', credit_applied_cents: 0, failure_message: 'Your card was declined.' })
    const ledger = await q(`select reason from public.credit_ledger where household_id = $1 order by id`, [o.household])
    expect(ledger.map((l) => l.reason)).toEqual(['goodwill', 'applied_to_order', 'reversal'])
    expect(await balance(o.household)).toBe(500)
    expect((await q(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'payment_failed'`, [o.id]))[0].n).toBe(1)
  })

  it('a booking fully covered by credit makes no card charge', async () => {
    const o = await readyOwner()
    await grantCredit(o.household, 5000)
    const before = stripe().intents.size
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day, '15:00'), useCredit: true })
    expect(r).toMatchObject({ ok: true, chargedCents: 0, creditCents: 2800 })
    expect(stripe().intents.size).toBe(before)
    expect(await balance(o.household)).toBe(2200)
    if (r.ok) expect((await q(`select stripe_payment_intent_id from public.orders where id = $1`, [r.orderId]))[0].stripe_payment_intent_id).toBeNull()
  })

  it('a booking with no saved card and not enough credit asks for a card and books nothing', async () => {
    const o = await readyOwner()
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day, '15:30') })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('no_card')
    expect((await q(`select count(*)::int n from public.shifts where household_id = $1`, [o.household]))[0].n).toBe(0)
  })

  it('refuses a time with no walker and offers nearby times without charging', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const restore = await noWalkers()
    const before = stripe().intents.size
    try {
      const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: await startOn(day, '16:00') })
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.code).toBe('no_walker_available')
    } finally {
      await restore()
    }
    expect(stripe().intents.size).toBe(before)
    expect((await q(`select count(*)::int n from public.orders where household_id = $1`, [o.household]))[0].n).toBe(0)
  })

  it('refuses a start less than 2 hours away', async () => {
    const r = await bookOneOff(owner.session, { service: 'walk30', dogIds: owner.dogs, start: addHours(new Date(), 1).toISOString() })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('TOO_SOON')
  })
})
