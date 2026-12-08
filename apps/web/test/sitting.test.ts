import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'

const { addLocalDays, localDate } = await import('@opc/core')
const { defaults } = await import('@opc/config')
const { quoteStay, bookStay, stayStarts } = await import('@/server/sitting')

// Days well ahead and clear of holidays, so the price is the plain per-visit price.
const today = localDate(new Date(), 'America/New_York')
let from = addLocalDays(today, 20)

let owner: Owner
beforeAll(async () => {
  for (let i = 0; i < 4; i++) await freeWalker()
  owner = await readyOwner()
  await saveCard(owner)
  const holidays = (await q(`select to_char(date, 'YYYY-MM-DD') d from public.holidays`)).map((r) => r.d as string)
  while ([0, 1, 2].some((n) => holidays.includes(addLocalDays(from, n)))) from = addLocalDays(from, 1)
})
afterAll(retireWalkers)

describe('pet sitting stays', () => {
  it('an overnight stay has a visit every night but not the morning it ends', () => {
    const tz = 'America/New_York'
    expect(stayStarts('overnight', '2027-03-01', '2027-03-04', ['19:00'], tz)).toHaveLength(3)
    expect(stayStarts('dropin30', '2027-03-01', '2027-03-02', ['17:00', '08:00'], tz)).toHaveLength(4)
  })

  it('quotes a drop-in stay as one visit per day per time', async () => {
    const to = addLocalDays(from, 1)
    const r = await quoteStay(owner.session, { service: 'dropin30', dogIds: owner.dogs, from, to, times: ['08:00', '17:00'] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.visits).toHaveLength(4)
    expect(r.data.conflicts).toEqual([])
    expect(r.data.totalCents).toBe(4 * defaults.prices.dropin30.oneOff)
    expect(r.data.lines.reduce((n, l) => n + l.cents, 0)).toBe(r.data.totalCents)
  })

  it('books a stay as one paid order with a shift per visit', async () => {
    const to = addLocalDays(from, 1)
    const r = await bookStay(owner.session, { service: 'dropin30', dogIds: owner.dogs, from, to, times: ['12:00'] })
    expect(r).toMatchObject({ ok: true })
    if (!r.ok) return
    expect(r.shiftIds).toHaveLength(2)
    const order = (await q(`select status, amount_cents from public.orders where id = $1`, [r.orderId]))[0]
    expect(order).toMatchObject({ status: 'paid', amount_cents: 2 * defaults.prices.dropin30.oneOff })
    const shifts = await q(`select duration_min, order_id from public.shifts where id = any($1)`, [r.shiftIds])
    expect(shifts.every((s) => s.duration_min === 30 && s.order_id === r.orderId)).toBe(true)
  })

  it('books overnights that run past the end of the day window', async () => {
    const to = addLocalDays(from, 2)
    const r = await bookStay(owner.session, { service: 'overnight', dogIds: owner.dogs, from, to, times: ['19:00'] })
    expect(r).toMatchObject({ ok: true })
    if (!r.ok) return
    expect(r.shiftIds).toHaveLength(2)
    expect(r.chargedCents).toBe(2 * defaults.prices.overnight.oneOff)
  })

  it('refuses a stay that starts in the past', async () => {
    const r = await quoteStay(owner.session, { service: 'dropin30', dogIds: owner.dogs, from: addLocalDays(today, -1), to: today, times: ['12:00'] })
    expect(r.ok).toBe(false)
  })
})
