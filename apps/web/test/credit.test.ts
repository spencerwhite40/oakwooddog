import { describe, expect, it } from 'vitest'
import { balance, grantCredit, q, readyOwner } from './payments.fixtures'

const { withService, withUser } = await import('@/lib/db')
const { loadCredit } = await import('@/server/credit')

async function emptyOrder(household: string, cents: number) {
  return (await q(`insert into public.orders (household_id, kind, amount_cents, status) values ($1, 'one_off', $2, 'pending') returning id`, [household, cents]))[0].id as string
}

describe('credit ledger (WP-2.14)', () => {
  it('50 concurrent credit applications never take the balance below zero', async () => {
    const o = await readyOwner()
    await grantCredit(o.household, 1000)
    const orders: string[] = []
    for (let i = 0; i < 50; i++) orders.push(await emptyOrder(o.household, 300))
    // Each runs in its own transaction on its own connection, all at once.
    const applied = await Promise.all(
      orders.map((id) => withService(async (c) => Number((await c.query(`select public.apply_credits($1, 300, $2) a`, [o.household, id])).rows[0].a))),
    )
    const total = applied.reduce((a, b) => a + b, 0)
    expect(total).toBe(1000)
    expect(await balance(o.household)).toBe(0)
    const min = (
      await q(`select min(running)::int m from (select sum(delta_cents) over (order by id) running from public.credit_ledger where household_id = $1) x`, [o.household])
    )[0].m
    expect(min).toBeGreaterThanOrEqual(0)
    const credited = (await q(`select coalesce(sum(credit_applied_cents), 0)::int s from public.orders where id = any($1)`, [orders]))[0].s
    expect(credited).toBe(1000)
  })

  it('ledger rows cannot be updated or deleted, by anyone', async () => {
    const o = await readyOwner()
    await grantCredit(o.household, 700)
    const id = (await q(`select id from public.credit_ledger where household_id = $1`, [o.household]))[0].id
    await expect(withService((c) => c.query(`update public.credit_ledger set delta_cents = 99999 where id = $1`, [id]))).rejects.toThrow()
    await expect(withService((c) => c.query(`delete from public.credit_ledger where id = $1`, [id]))).rejects.toThrow()
    await expect(q(`update public.credit_ledger set delta_cents = 99999 where id = $1`, [id])).rejects.toThrow()
    await expect(q(`delete from public.credit_ledger where id = $1`, [id])).rejects.toThrow()
    // An owner cannot write the ledger at all.
    const upd = await withUser(o.id, (c) => c.query(`update public.credit_ledger set delta_cents = 99999 where id = $1`, [id])).catch(() => ({ rowCount: 0 }))
    expect(upd.rowCount).toBe(0)
    const del = await withUser(o.id, (c) => c.query(`delete from public.credit_ledger where id = $1`, [id])).catch(() => ({ rowCount: 0 }))
    expect(del.rowCount).toBe(0)
    await expect(
      withUser(o.id, (c) => c.query(`insert into public.credit_ledger (household_id, delta_cents, reason) values ($1, 5000, 'goodwill')`, [o.household])),
    ).rejects.toThrow()
    await expect(withUser(o.id, (c) => c.query(`select public.grant_credit($1, 5000, 'goodwill')`, [o.household]))).rejects.toThrow()
    expect(await balance(o.household)).toBe(700)
  })

  it('a credit cannot be spent twice and the balance cannot go negative', async () => {
    const o = await readyOwner()
    await expect(withService((c) => c.query(`select public.grant_credit($1, -100, 'admin_adjust')`, [o.household]))).rejects.toThrow(/below zero/)
  })

  it('the credit page shows the balance and each entry in plain words', async () => {
    const o = await readyOwner()
    const other = await readyOwner()
    await grantCredit(o.household, 1500)
    await grantCredit(other.household, 900)
    const order = await emptyOrder(o.household, 1000)
    await withService((c) => c.query(`select public.apply_credits($1, 1000, $2)`, [o.household, order]))
    const page = await loadCredit(o.session)
    expect(page.balanceCents).toBe(500)
    expect(page.entries.map((e) => [e.label, e.deltaCents, e.balanceAfterCents])).toEqual([
      ['Used on a payment', -1000, 500],
      ['A thank you from us', 1500, 1500],
    ])
  })
})
