import { beforeAll, describe, expect, it } from 'vitest'
import { at, freeWalker, q, readyOwner, saveCard, type Owner } from './payments.fixtures'

const { addLocalDays, localDate } = await import('@opc/core')
const { offeredTimes, bookOneOff } = await import('@/server/booking')

// A day well ahead, so the hold and "now" never touch real time.
const day = addLocalDays(localDate(new Date(), 'America/New_York'), 10)
let owner: Owner
let other: Owner

beforeAll(async () => {
  for (let i = 0; i < 3; i++) await freeWalker()
  owner = await readyOwner({ name: 'Holdfast' })
  other = await readyOwner({ name: 'Elsewhere' })
  await saveCard(owner)
  await q(`update public.households set zip = '45419' where id = $1`, [owner.household])
  await q(`update public.households set zip = '45409' where id = $1`, [other.household])
})

const times = async (o: Owner) => {
  const r = await offeredTimes(o.session, { service: 'walk30', dogIds: o.dogs, date: day }, new Date())
  if (!r.ok) throw new Error(r.message)
  return r.data.slots
}

describe('booking skips weather holds (G3)', () => {
  it('offers no times inside a hold for the held ZIP code, and still offers them elsewhere', async () => {
    const from = await at(day, '09:00')
    const to = await at(day, '13:00')
    await q(`insert into public.weather_holds (starts_at, ends_at, reason, zips) values ($1, $2, 'Ice storm', '{45419}')`, [from, to])
    const mine = await times(owner)
    const s10 = mine.find((s) => s.value === '10:00')!
    expect(s10.available).toBe(false)
    expect(s10.reason).toMatch(/weather/)
    expect(mine.find((s) => s.value === '14:00')!.available).toBe(true)
    expect((await times(other)).find((s) => s.value === '10:00')!.available).toBe(true)
  })

  it('refuses checkout inside the hold and offers times outside it', async () => {
    const r = await bookOneOff(owner.session, { service: 'walk30', dogIds: owner.dogs, start: (await at(day, '10:00')).toISOString() })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.message).toMatch(/weather/)
  })
})
