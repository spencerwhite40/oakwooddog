import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'

// D-14: a closed day (blackout date) offers no bookable times and checkout refuses it, pointing to the
// nearest open times on another day. The day after stays bookable.

const { addLocalDays, localDate } = await import('@opc/core')
const { bookOneOff, offeredTimes } = await import('@/server/booking')

const today = localDate(new Date(), 'America/New_York')
const closed = addLocalDays(today, 8)
const open = addLocalDays(today, 9)
const startOn = async (date: string, time = '10:00') => (await at(date, time)).toISOString()

let owner: Owner
beforeAll(async () => {
  for (let i = 0; i < 3; i++) await freeWalker()
  owner = await readyOwner()
  await saveCard(owner)
  await q(`delete from public.holidays where date in ($1, $2)`, [closed, open])
  await q(`insert into public.blackout_dates (date, reason) values ($1, 'Staff day off')`, [closed])
})
afterAll(async () => {
  await q(`delete from public.blackout_dates where date = $1`, [closed])
  await retireWalkers()
})

describe('closed days (D-14)', () => {
  it('offers no times on a closed day, with the reason', async () => {
    const r = await offeredTimes(owner.session, { service: 'walk30', dogIds: owner.dogs, date: closed })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.slots.length).toBeGreaterThan(0)
    expect(r.data.slots.every((s) => !s.available)).toBe(true)
    expect(r.data.slots[0]!.reason).toBe('We are closed that day. Try another day.')
    const next = await offeredTimes(owner.session, { service: 'walk30', dogIds: owner.dogs, date: open })
    expect(next.ok && next.data.slots.some((s) => s.available)).toBe(true)
  })

  it('refuses to book a closed day and suggests times on the next open day', async () => {
    const r = await bookOneOff(owner.session, { service: 'walk30', dogIds: owner.dogs, start: await startOn(closed) })
    expect(r).toMatchObject({ ok: false, code: 'no_walker_available', message: expect.stringContaining('closed') })
    if (r.ok || !('nearby' in r)) throw new Error('expected nearby times')
    expect(r.nearby!.length).toBeGreaterThan(0)
    expect(r.nearby!.every((t) => localDate(new Date(t), 'America/New_York') !== closed)).toBe(true)
    expect(await q(`select 1 from public.shifts where household_id = $1`, [owner.household])).toHaveLength(0)
    expect(await q(`select 1 from public.orders where household_id = $1`, [owner.household])).toHaveLength(0)
  })

  it('anyone can read closed days, only admins can change them', async () => {
    const { withAnon, withUser } = await import('@/lib/db')
    expect(await withAnon(async (c) => (await c.query(`select date from public.blackout_dates where date = $1`, [closed])).rowCount)).toBe(1)
    await expect(withUser(owner.id, (c) => c.query(`insert into public.blackout_dates (date, reason) values ($1, 'owner try')`, [open]))).rejects.toThrow(/row-level security|permission denied/)
    expect(await withUser(owner.id, async (c) => (await c.query(`delete from public.blackout_dates where date = $1`, [closed])).rowCount)).toBe(0)
  })
})
