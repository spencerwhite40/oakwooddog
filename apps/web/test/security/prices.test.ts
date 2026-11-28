import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from '../payments.fixtures'
import { as } from '../../../../packages/db/test/helpers'

// S-05: a price or a walker's pay can't be set from a form field or a direct write. The server prices every
// booking from config; the client's numbers are ignored, and the price and pay columns refuse user writes.

const { addLocalDays, localDate } = await import('@opc/core')
const { bookOneOff, quoteBooking } = await import('@/server/booking')
const { linesTotal } = await import('@/components/booking/quoteLines')

/** Refused outright, or let through with no row changed. */
async function blocked(p: Promise<{ rowCount: number | null }>) {
  let rows: number | null = null
  try {
    rows = (await p).rowCount
  } catch (e) {
    expect((e as Error).message).toMatch(/permission denied|row-level security|FORBIDDEN/)
    return
  }
  expect(rows).toBe(0)
}

let owner: Owner
let day: string
beforeAll(async () => {
  for (let i = 0; i < 3; i++) await freeWalker()
  owner = await readyOwner()
  await saveCard(owner)
  day = addLocalDays(localDate(new Date(), 'America/New_York'), 8)
})
afterAll(() => retireWalkers())

describe('price and pay from a form field', () => {
  it('charges the quoted price and posts the normal pay, whatever the form adds', async () => {
    const start = (await at(day, '14:00')).toISOString()
    const base = { service: 'walk30', dogIds: owner.dogs, start }
    const quote = await quoteBooking(owner.session, base)
    expect(quote.ok).toBe(true)
    const tampered = {
      ...base,
      priceCents: 1,
      amountCents: 1,
      totalCents: 1,
      customerPriceCents: 1,
      lines: [{ description: 'walk', amountCents: 1 }],
      postedPayCents: 99999,
      payCents: 99999,
      surchargeCents: -5000,
      creditCents: 100000,
    }
    const r = await bookOneOff(owner.session, tampered)
    expect(r.ok).toBe(true)
    if (!r.ok || !quote.ok) return
    const order = (await q(`select amount_cents, card_cents from public.orders where id = $1`, [r.orderId]))[0]
    const total = linesTotal(quote.data.lines)
    expect(total).toBeGreaterThan(100)
    expect(order.amount_cents).toBe(total)
    expect(order.card_cents).toBe(total)
    const shift = (await q(`select customer_price_cents, posted_pay_cents from public.shifts where order_id = $1`, [r.orderId]))[0]
    expect(shift.customer_price_cents).toBe(total)
    expect(shift.posted_pay_cents).toBeLessThan(total)
  })

  it('refuses an owner or walker who writes a price, a pay or an order total directly', async () => {
    const shift = (await q(`select id, order_id from public.shifts where order_id is not null and household_id = $1 limit 1`, [owner.household]))[0]
    await blocked(as(owner.id, (c) => c.query(`update public.shifts set customer_price_cents = 1 where id = $1`, [shift.id])))
    await blocked(as(owner.id, (c) => c.query(`update public.orders set amount_cents = 1 where id = $1`, [shift.order_id])))
    const walker = await freeWalker()
    await q(`update public.shifts set state = 'claimed', walker_id = $2, claimed_at = now() where id = $1`, [shift.id, walker])
    await blocked(as(walker, (c) => c.query(`update public.shifts set posted_pay_cents = 99999 where id = $1`, [shift.id])))
    await blocked(as(walker, (c) => c.query(`insert into public.payout_lines (walker_id, shift_id, pay_cents) values ($1, $2, 99999)`, [walker, shift.id])))
    const after = (await q(`select customer_price_cents, posted_pay_cents from public.shifts where id = $1`, [shift.id]))[0]
    expect(after.customer_price_cents).toBeGreaterThan(1)
    expect(after.posted_pay_cents).toBeLessThan(99999)
  })
})
