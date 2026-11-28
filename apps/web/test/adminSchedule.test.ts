import { beforeAll, describe, expect, it } from 'vitest'
import { at, audits, claimAs, dayFromToday, newAdmin, newOwner, newWalker, outboxRows, q, redirectOf, shiftAt, signIn } from './ops.fixtures'

// WP-3.9 / D-02 schedule, P-22 boost pay and P-23 offers.

const { boostPay, sendOffer } = await import('@/server/adminScheduleActions')
const { acceptOffer, declineOffer } = await import('@/server/walkerOfferActions')
const { loadSchedule, loadShiftDrawer, freeWalkersByHour, boostPreview } = await import('@/server/adminSchedule')
const { runPayJob } = await import('@/lib/walkerJobs')
const { getConfig } = await import('@/lib/config')
const { withUser, rpc } = await import('@/lib/db')

let admin: string
let near: string
let far: string
let noHours: string
let home: Awaited<ReturnType<typeof newOwner>>
const day = dayFromToday(3)

const shiftRow = async (id: string) =>
  (await q(`select state, walker_id, claim_source, posted_pay_cents, posted_rate_cents_per_hr, pay_override_cents, pay_override_reason, locked_pay_cents from public.shifts where id = $1`, [id]))[0]

beforeAll(async () => {
  admin = await newAdmin()
  near = await newWalker({ first: 'Nina' })
  far = await newWalker({ first: 'Farah', home: { lat: 39.9, lng: -84.4 } })
  noHours = await newWalker({ first: 'Hal', available: false })
  home = await newOwner()
})

describe('P-22 boost pay', () => {
  it('refuses anyone but an admin', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '09:00'))
    signIn(home.owner)
    expect(await redirectOf(boostPay({ shiftId: shift, rate: '24', reason: 'Hard to fill' }))).toBe('/app')
    signIn(near)
    expect(await redirectOf(boostPay({ shiftId: shift, rate: '24', reason: 'Hard to fill' }))).toBe('/walker')
    const r = await withUser(near, (c) => rpc(c, 'admin_boost_pay', [shift, 2400, 'mine now']))
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect((await shiftRow(shift)).posted_rate_cents_per_hr).toBe(2000)
  })

  it('needs a reason and a higher rate', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '09:30'))
    signIn(admin)
    const noReason = await boostPay({ shiftId: shift, rate: '24', reason: ' ' })
    expect(noReason.ok).toBe(false)
    if (!noReason.ok) expect(noReason.fields?.reason).toBeTruthy()
    const lower = await boostPay({ shiftId: shift, rate: '18', reason: 'Testing a cut' })
    expect(lower.ok).toBe(false)
    if (!lower.ok) expect(lower.fields?.rate).toMatch(/pay more/)
  })

  it('raises the posted pay, shows take per hour, tells walkers who saved the walk, and writes the audit row', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '10:00'))
    await q(`insert into public.shift_favorites (walker_id, shift_id) values ($1, $2)`, [near, shift])
    signIn(admin)
    const preview = boostPreview(2400, 35, 2800)
    expect(preview).toEqual({ payCents: 1400, takeCents: 1400, takePerHrCents: 2400 })
    const r = await boostPay({ shiftId: shift, rate: '24', reason: 'Rainy morning, nobody claimed' })
    expect(r).toEqual({ ok: true, data: { rateCentsPerHr: 2400, payCents: 1400, takePerHrCents: 2400, aboveBand: false, notified: 1 } })
    expect(await shiftRow(shift)).toMatchObject({ posted_pay_cents: 1400, posted_rate_cents_per_hr: 2400, pay_override_cents: null })
    const notice = (await outboxRows('pay_increased')).filter((n) => n.data.shift_id === shift)
    expect(notice).toEqual([expect.objectContaining({ user_id: near, data: { shift_id: shift, hourly_cents: 2400 } })])
    const a = await audits('shift', shift)
    expect(a).toEqual([expect.objectContaining({ actor_id: admin, action: 'boost_pay', reason: 'Rainy morning, nobody claimed', before: { rate_cents_per_hr: 2000, pay_cents: 1167 } })])
    const ev = await q(`select event, actor_role, payload from public.shift_events where shift_id = $1 and event = 'pay_boosted'`, [shift])
    expect(ev[0].payload).toMatchObject({ from_rate: 2000, to_rate: 2400, to_pay: 1400 })
    // The 15-minute pay job never takes a boost back.
    await runPayJob(new Date(), await getConfig())
    expect((await shiftRow(shift)).posted_pay_cents).toBeGreaterThanOrEqual(1400)
  })

  it('above the band it becomes an override with the reason, and claim locks it', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '10:30'))
    signIn(admin)
    const r = await boostPay({ shiftId: shift, rate: '35', reason: 'Holiday weekend' })
    expect(r).toMatchObject({ ok: true, data: { payCents: 2042, aboveBand: true } })
    expect(await shiftRow(shift)).toMatchObject({ pay_override_cents: 2042, pay_override_reason: 'Holiday weekend' })
    expect((await claimAs(near, shift)).ok).toBe(true)
    expect((await shiftRow(shift)).locked_pay_cents).toBe(2042)
  })

  it('asks for a confirmation when take per hour falls below the floor', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '11:00'))
    signIn(admin)
    const r = await boostPay({ shiftId: shift, rate: '45', reason: 'Last resort' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fields?.confirmLowTake).toBeTruthy()
    expect((await shiftRow(shift)).posted_rate_cents_per_hr).toBe(2000)
    const ok = await boostPay({ shiftId: shift, rate: '45', reason: 'Last resort', confirmLowTake: true })
    expect(ok).toMatchObject({ ok: true, data: { payCents: 2625, takePerHrCents: 300 } })
  })
})

describe('P-23 send an offer', () => {
  it('lists only eligible walkers, with distance and a scorecard', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '12:00'))
    const drawer = await loadShiftDrawer(admin, shift, await getConfig())
    const ids = drawer!.candidates!.eligible.map((w) => w.walkerId)
    expect(ids).toContain(near)
    expect(ids).not.toContain(far)
    expect(ids).not.toContain(noHours)
    const nina = drawer!.candidates!.eligible.find((w) => w.walkerId === near)!
    expect(nina.distanceMiles).toBeLessThan(1)
    expect(nina).toMatchObject({ completedWalks: 0, activeStrikes: 0 })
  })

  it('refuses an ineligible walker, with the reason, and keeps any boost from sticking', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '12:30'))
    signIn(admin)
    const tooFar = await sendOffer({ shiftId: shift, walkerId: far, reason: 'Regular walker' })
    expect(tooFar).toMatchObject({ ok: false, message: expect.stringMatching(/farther/) })
    const outside = await sendOffer({ shiftId: shift, walkerId: noHours, reason: 'Regular walker', boostRate: '26', boostReason: 'Sweetener' })
    expect(outside).toMatchObject({ ok: false, message: expect.stringMatching(/availability/) })
    expect((await shiftRow(shift)).posted_rate_cents_per_hr).toBe(2000)
    expect(await q(`select 1 from public.offers where shift_id = $1`, [shift])).toHaveLength(0)
  })

  it('sends the offer with an expiry and never assigns the walk; the walker accepts', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '13:00'))
    signIn(admin)
    const r = await sendOffer({ shiftId: shift, walkerId: near, reason: 'Knows the dog', expiresMinutes: 90, boostRate: '25', boostReason: 'Short notice' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data!.boost).toMatchObject({ rateCentsPerHr: 2500 })
    const mins = (new Date(r.data!.expiresAt).getTime() - Date.now()) / 60_000
    expect(mins).toBeGreaterThan(88)
    expect(mins).toBeLessThan(91)
    // Admin cannot force a shift: it stays open until the walker says yes.
    expect(await shiftRow(shift)).toMatchObject({ state: 'open', walker_id: null })
    expect((await outboxRows('shift_offer')).some((n) => n.user_id === near && n.data.shift_id === shift)).toBe(true)
    expect((await audits('shift', shift)).map((a) => a.action)).toEqual(['boost_pay', 'offer'])
    const again = await sendOffer({ shiftId: shift, walkerId: near, reason: 'Second try' })
    expect(again).toMatchObject({ ok: false, message: expect.stringMatching(/already has an open offer/) })

    signIn(near)
    expect(await acceptOffer(r.data!.offerId)).toEqual({ ok: true })
    expect(await shiftRow(shift)).toMatchObject({ state: 'claimed', walker_id: near, claim_source: 'offer' })
    expect((await q(`select status from public.offers where id = $1`, [r.data!.offerId]))[0].status).toBe('accepted')
  })

  it('an expired offer cannot be accepted, and a declined one leaves the walk open', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '15:00'))
    signIn(admin)
    const first = await sendOffer({ shiftId: shift, walkerId: near, reason: 'Try Nina', expiresMinutes: 15 })
    if (!first.ok) throw new Error(first.message)
    await q(`update public.offers set expires_at = now() - interval '1 minute' where id = $1`, [first.data!.offerId])
    signIn(near)
    expect(await acceptOffer(first.data!.offerId)).toMatchObject({ ok: false, code: 'OFFER_EXPIRED' })
    expect((await shiftRow(shift)).state).toBe('open')

    signIn(admin)
    const second = await sendOffer({ shiftId: shift, walkerId: near, reason: 'Try again' })
    if (!second.ok) throw new Error(second.message)
    signIn(near)
    expect(await declineOffer(second.data!.offerId)).toEqual({ ok: true })
    expect(await shiftRow(shift)).toMatchObject({ state: 'open', walker_id: null })
    expect(await acceptOffer(second.data!.offerId)).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
    // Another walker cannot take someone else's offer.
    signIn(admin)
    const third = await sendOffer({ shiftId: shift, walkerId: near, reason: 'Third' })
    if (!third.ok) throw new Error(third.message)
    signIn(far)
    expect(await acceptOffer(third.data!.offerId)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('the SQL refuses non-admins and walks that are not open', async () => {
    const shift = await shiftAt(home.hh, home.dog, at(day, '16:00'))
    expect(await withUser(home.owner, (c) => rpc(c, 'admin_send_offer', [shift, near, 'sneaky', 60]))).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    await claimAs(near, shift)
    expect(await withUser(admin, (c) => rpc(c, 'admin_send_offer', [shift, far, 'reassign', 60]))).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
  })
})

describe('D-02 schedule', () => {
  it('lists the day, filters by walker and status, and flags open walks under 6 hours', async () => {
    const cfg = await getConfig()
    const soon = await shiftAt(home.hh, home.dog, new Date(Date.now() + 3 * 3_600_000))
    const today = await loadSchedule(admin, { view: 'day', date: dayFromToday(0) }, cfg)
    const tomorrowCheck = await loadSchedule(admin, { view: 'day', date: dayFromToday(1) }, cfg)
    const row = [...today.shifts, ...tomorrowCheck.shifts].find((s) => s.id === soon)!
    expect(row.needsAttention).toBe(true)
    expect(row.hoursUntil).toBeLessThan(6)

    const week = await loadSchedule(admin, { view: 'week', date: day }, cfg)
    expect(week.days).toHaveLength(7)
    const mine = await loadSchedule(admin, { view: 'day', date: day, walker: near }, cfg)
    expect(mine.shifts.length).toBeGreaterThan(0)
    expect(mine.shifts.every((s) => s.walkerId === near)).toBe(true)
    const open = await loadSchedule(admin, { view: 'day', date: day, status: 'open' }, cfg)
    expect(open.shifts.every((s) => s.state === 'open')).toBe(true)
    expect(open.shifts.every((s) => !s.needsAttention)).toBe(true)
  })

  it('counts free walkers per hour, so gaps show', async () => {
    const cfg = await getConfig()
    const gapDay = dayFromToday(5)
    const before = await freeWalkersByHour(admin, gapDay, cfg)
    expect(before).toHaveLength(14)
    const nine = before.find((h) => h.hour === '09:00')!.free
    const three = before.find((h) => h.hour === '15:00')!.free
    expect(three).toBe(nine)
    expect(nine).toBeGreaterThan(0)
    // An open walk at 15:00 needs one of them.
    await shiftAt(home.hh, home.dog, at(gapDay, '15:00'))
    const after = await freeWalkersByHour(admin, gapDay, cfg)
    expect(after.find((h) => h.hour === '15:00')!.free).toBe(three - 1)
    expect(after.find((h) => h.hour === '09:00')!.free).toBe(nine)
  })
})
