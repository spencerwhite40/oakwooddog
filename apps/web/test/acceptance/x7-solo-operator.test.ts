import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { addMs, claimAs, hours, newAdmin, newWalker, one, outbox, q, readyOwner, shiftAt, walkThrough } from './fixtures'

// Scenario: a solo launch. The business owner is an admin who also walks; with config solo.enabled every new
// walk is claimed for them the moment it is created, the client hears their walker is confirmed, the owner
// walks it end to end, and no payout is made to the business owner. A walk the owner cannot take stays open
// for the usual unclaimed alerts; with solo mode off, walks go back on the board for hired walkers.

const { db } = await import('@/lib/db')
const { seedAdmin } = await import('@opc/db')
const { appSession, appSessionFor } = await import('@/lib/walkerToken')

async function walkingAdmin(first = 'Sam'): Promise<string> {
  const c = await db().connect()
  try {
    return (await seedAdmin(c, `${randomUUID()}@example.test`, 'a-long-enough-password', undefined, { walks: true, firstName: first })).id
  } finally {
    c.release()
  }
}

// One business owner for the whole file: solo mode always picks the first walking admin.
const boss = await walkingAdmin()
const solo = (on: boolean) => q(`update public.config set value = jsonb_set(value, '{enabled}', $1::jsonb) where key = 'solo'`, [JSON.stringify(on)])
const shift = (id: string) => one(`select state, walker_id, claim_source from public.shifts where id = $1`, [id])

describe('solo launch: the business owner is the only walker', () => {
  it('setting up the admin turns solo mode on, and the admin may claim without the hired-walker gates', async () => {
    expect((await one(`select value from public.config where key = 'solo'`)).value).toEqual({ enabled: true })
    expect((await one(`select public.walker_claim_block_core($1) b`, [boss])).b).toBeNull()
    expect((await one(`select first_name from public.profiles where id = $1`, [boss])).first_name).toBe('Sam')
    // An office-only admin has no walker profile and cannot claim.
    const office = await newAdmin()
    expect((await one(`select public.walker_claim_block_core($1) b`, [office])).b).toBe('FORBIDDEN')
  })

  it('claims every new walk for the owner, tells the client, and pays the owner nothing', async () => {
    await solo(true)
    const o = await readyOwner()
    const id = await shiftAt(o.household, o.dogs, addMs(new Date(), hours(30)))
    expect(await shift(id)).toMatchObject({ state: 'claimed', walker_id: boss, claim_source: 'auto_book' })
    const told = await outbox(o.id, 'walker_confirmed')
    expect(told.map((r) => r.data.shift_id)).toContain(id)
    expect((await outbox(boss, 'auto_booked')).map((r) => r.data.shift_id)).toContain(id)

    // The client sees the owner as their walker.
    const mine = await db().query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: o.id, role: 'authenticated' })]).then(async () => {
      const r = await db().query(`select first_name from public.owner_my_walkers()`)
      await db().query(`select set_config('request.jwt.claims', '', false)`)
      return r.rows
    })
    expect(mine.map((r) => r.first_name)).toContain('Sam')

    await walkThrough(id, boss, o.dogs)
    expect((await shift(id)).state).toBe('complete')
    expect(await q(`select 1 from public.payout_lines where shift_id = $1`, [id])).toHaveLength(0)
    await solo(false)
  })

  it('leaves a walk the owner cannot take open, for the unclaimed alerts', async () => {
    await solo(true)
    const o = await readyOwner()
    const start = addMs(new Date(), hours(50))
    const first = await shiftAt(o.household, o.dogs, start)
    const clash = await shiftAt(o.household, o.dogs, addMs(start, 10 * 60_000))
    expect((await shift(first)).walker_id).toBe(boss)
    expect(await shift(clash)).toMatchObject({ state: 'open', walker_id: null })
    await solo(false)
  })

  it('with solo mode off, new walks go on the board and a hired walker claims them', async () => {
    await solo(false)
    const o = await readyOwner()
    const id = await shiftAt(o.household, o.dogs, addMs(new Date(), hours(70)))
    expect(await shift(id)).toMatchObject({ state: 'open', walker_id: null })
    const hired = await newWalker()
    expect((await claimAs(hired, id)).ok).toBe(true)
    expect((await shift(id)).walker_id).toBe(hired)
  })

  it('lets the walking admin use the walker phone app; an office-only admin cannot', async () => {
    expect(await appSessionFor(boss)).not.toBeNull()
    expect(await appSessionFor(await newAdmin())).toBeNull()
  })

  it('never accepts a cookie-signed walk step sent from another site', async () => {
    const url = 'http://localhost:3000/api/walker/shifts/x/arrive'
    expect(await appSession(new Request(url, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }))).toBeNull()
    expect(await appSession(new Request(url, { method: 'POST', headers: { origin: 'https://evil.example', host: 'localhost:3000' } }))).toBeNull()
    expect(await appSession(new Request(url, { method: 'POST' }))).toBeNull()
  })
})
