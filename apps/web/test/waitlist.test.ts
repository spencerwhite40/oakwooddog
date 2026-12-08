import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, freeWalker, noWalkers, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'

const { addLocalDays, localDate } = await import('@opc/core')
const w = await import('@/server/waitlist')
const { bookOneOff } = await import('@/server/booking')

// One walker, working 9 to 12 every day; a busy block on the test day takes 10:00 away.
const today = localDate(new Date(), 'America/New_York')
const day = addLocalDays(today, 8)
let owner: Owner
let walker: string
let restore: () => Promise<void>
let calendar: string

beforeAll(async () => {
  restore = await noWalkers()
  walker = await freeWalker()
  await q(`update public.availability set start_local_time = '09:00', end_local_time = '12:00' where walker_id = $1`, [walker])
  owner = await readyOwner()
  calendar = (await q(`insert into public.external_calendars (walker_id, url) values ($1, 'https://calendar.example.com/w.ics') returning id`, [walker]))[0].id as string
  await q(`insert into public.external_busy (calendar_id, walker_id, starts_at, ends_at) values ($1, $2, $3, $4)`, [calendar, walker, await at(day, '09:45'), await at(day, '10:45')])
})
afterAll(async () => {
  await q(`delete from public.external_calendars where id = $1`, [calendar])
  await retireWalkers()
  await restore()
})

describe('a taken time', () => {
  it('suggests the nearest open times that day and the same time on the next days', async () => {
    const want = (await at(day, '10:00')).toISOString()
    const r = await w.alternatives(owner.session, { service: 'walk30', dogIds: owner.dogs, start: want })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const clock = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
    expect(r.data.sameDay.map((o) => clock(o.start))).not.toContain('10:00')
    expect(r.data.sameDay.length).toBeGreaterThan(0)
    expect(r.data.sameDay.every((o) => o.date === day)).toBe(true)
    expect(r.data.sameTime[0]).toMatchObject({ date: addLocalDays(day, 1) })
    expect(clock(r.data.sameTime[0]!.start)).toBe('10:00')
    expect(r.data.nextOpenDay).toBeNull()
    expect(r.data.waiting).toBe(false)
  })

  it('points to the next open day when the whole day is full', async () => {
    const full = addLocalDays(day, 2)
    await q(`insert into public.external_busy (calendar_id, walker_id, starts_at, ends_at) values ($1, $2, $3, $4)`, [calendar, walker, await at(full, '06:00'), await at(full, '23:00')])
    const r = await w.alternatives(owner.session, { service: 'walk30', dogIds: owner.dogs, start: (await at(full, '10:00')).toISOString() })
    expect(r.ok && r.data.sameDay).toEqual([])
    expect(r.ok && r.data.nextOpenDay?.date).toBe(addLocalDays(full, 1))
  })
})

describe('the waitlist', () => {
  it('waits, then tells the owner with a link when the time opens', async () => {
    const want = (await at(day, '10:00')).toISOString()
    const j = await w.joinWaitlist(owner.session, { service: 'walk30', dogIds: owner.dogs, start: want, flexMinutes: 0 })
    expect(j.ok).toBe(true)
    // Joining twice keeps one request.
    expect((await w.joinWaitlist(owner.session, { service: 'walk30', dogIds: owner.dogs, start: want, flexMinutes: 30 })).ok).toBe(true)
    const mine = await w.myWaitlist(owner.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ status: 'waiting', flexMinutes: 30 })
    expect((await w.alternatives(owner.session, { service: 'walk30', dogIds: owner.dogs, start: want })).ok && (await w.alternatives(owner.session, { service: 'walk30', dogIds: owner.dogs, start: want }))).toMatchObject({ data: { waiting: true } })

    // Still taken: nothing is sent.
    expect((await w.checkWaitlist()).notified).toBe(0)

    // The walker's plans move: 10:00 opens.
    await q(`delete from public.external_busy where calendar_id = $1 and starts_at = $2`, [calendar, await at(day, '09:45')])
    const r = await w.checkWaitlist()
    expect(r.notified).toBe(1)
    const out = (await q(`select data from public.notification_outbox where user_id = $1 and kind = 'waitlist_open'`, [owner.id]))[0]
    expect(out.data).toMatchObject({ book_service: 'walk30', book_date: day })
    expect((await w.myWaitlist(owner.id))[0]!.status).toBe('notified')
    // Told once only.
    expect((await w.checkWaitlist()).notified).toBe(0)

    const { waitlistLink } = await import('@/lib/notify')
    expect(waitlistLink(out.data)).toMatch(new RegExp(`^/app/book\\?service=walk30&date=${day}&time=10%3A00&dogs=`))
  })

  it('shows demand to the admin and lets the owner leave', async () => {
    const [entry] = await w.myWaitlist(owner.id)
    expect((await w.waitlistDemand()).some((d) => d.id === entry!.id)).toBe(true)
    expect(await w.leaveWaitlist(owner.id, entry!.id)).toBe(true)
    expect(await w.myWaitlist(owner.id)).toEqual([])
  })

  it('refuses a time too soon to wait for', async () => {
    const soon = new Date(Date.now() + 60 * 60_000).toISOString()
    expect((await w.joinWaitlist(owner.session, { service: 'walk30', dogIds: owner.dogs, start: soon })).ok).toBe(false)
  })

  it('closes the request once the owner books that time', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const want = (await at(addLocalDays(day, 3), '11:00')).toISOString()
    expect((await w.joinWaitlist(o.session, { service: 'walk30', dogIds: o.dogs, start: want })).ok).toBe(true)
    const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: want })
    expect(r.ok).toBe(true)
    expect(await w.myWaitlist(o.id)).toEqual([])
    expect((await q(`select status from public.slot_waitlist where owner_id = $1`, [o.id]))[0].status).toBe('booked')
  })
})
