import { beforeAll, describe, expect, it } from 'vitest'
import { at, audits, claimAs, dayFromToday, newAdmin, newOwner, newWalker, outboxRows, q, redirectOf, shiftAt, signIn } from './ops.fixtures'

// WP-3.13 / G3 weather holds: D-04 for admin, O-18 and P-19 for owners.

const { declareWeatherHold, liftWeatherHold, previewWeatherHold } = await import('@/server/adminWeatherActions')
const { chooseWeatherOption } = await import('@/server/weatherChoiceActions')
const { loadHoldChoice, loadHolds, runWeatherSweep } = await import('@/server/weatherHolds')
const cron = await import('@/app/api/cron/weather/route')
const { getConfig } = await import('@/lib/config')
const { withUser, rpc } = await import('@/lib/db')
const { fakeStripe } = await import('@/lib/stripe')

const balance = async (hh: string) => Number((await q(`select public.credit_balance($1) b`, [hh]))[0].b)
const state = async (id: string) => (await q(`select state, cancel_reason, cancel_fee_cents, cancel_credit_cents, weather_hold_id from public.shifts where id = $1`, [id]))[0]

let admin: string
let walker: string
const day = dayFromToday(4)

beforeAll(async () => {
  admin = await newAdmin()
  walker = await newWalker({ first: 'Wren' })
  await newWalker({ first: 'Spare' })
})

/** A paid order on the fake card for one walk, so a refund has a payment to go back to. */
async function paidOrder(hh: string, cents = 2800) {
  const pi = `pi_fake_weather_${Math.random().toString(16).slice(2)}`
  fakeStripe().intents.set(pi, { id: pi, amount: cents, customer: 'cus_fake', pm: 'pm_fake', status: 'succeeded', metadata: {}, refunded: 0, chargeId: `ch_${pi}` } as never)
  return (
    await q(`insert into public.orders (household_id, kind, amount_cents, card_cents, stripe_payment_intent_id, status, description) values ($1, 'one_off', $2, $2, $3, 'paid', 'Walk') returning id`, [hh, cents, pi])
  )[0].id as string
}

describe('D-04 declare a hold', () => {
  it('refuses non-admins', async () => {
    const o = await newOwner()
    signIn(o.owner)
    expect(await redirectOf(declareWeatherHold({ starts: `${day}T08:00`, ends: `${day}T12:00`, reason: 'Ice' }))).toBe('/app')
    expect(await withUser(walker, (c) => rpc(c, 'declare_weather_hold', [at(day, '08:00'), at(day, '12:00'), 'Ice', null]))).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('previews, then cancels exactly the walks inside the range, credits each owner in full, with no fees, deductions or strikes', async () => {
    const a = await newOwner('45419', 'Ann')
    const b = await newOwner('45419', 'Ben')
    const before = await shiftAt(a.hh, a.dog, at(day, '07:30'))
    const openIn = await shiftAt(a.hh, a.dog, at(day, '08:00'))
    const claimedIn = await shiftAt(b.hh, b.dog, at(day, '11:30'))
    const atEnd = await shiftAt(b.hh, b.dog, at(day, '12:00'))
    const done = await shiftAt(b.hh, b.dog, at(day, '09:00'), { state: 'cancelled', cancelled_at: new Date(), cancelled_by: 'owner' })
    expect((await claimAs(walker, claimedIn)).ok).toBe(true)

    signIn(admin)
    const form = { starts: `${day}T08:00`, ends: `${day}T12:00`, reason: 'Ice storm warning from the National Weather Service' }
    const preview = await previewWeatherHold(form)
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.data!.walks.map((w) => w.shiftId).sort()).toEqual([openIn, claimedIn].sort())
    expect(preview.data!).toMatchObject({ creditCents: 5600, owners: 2, walkers: 1 })
    expect(preview.data!.ownerText).toMatch(/cancelled for weather/)
    expect(await state(openIn)).toMatchObject({ state: 'open' })

    const r = await declareWeatherHold(form)
    expect(r).toMatchObject({ ok: true, data: { cancelled: 2, creditedCents: 5600 } })
    const holdId = r.ok ? r.data!.holdId : ''
    for (const id of [openIn, claimedIn]) expect(await state(id)).toMatchObject({ state: 'cancelled', cancel_reason: 'weather_hold', cancel_fee_cents: 0, cancel_credit_cents: 2800, weather_hold_id: holdId })
    for (const id of [before, atEnd]) expect((await state(id)).state).toBe('open')
    expect((await state(done)).weather_hold_id).toBeNull()
    expect(await balance(a.hh)).toBe(2800)
    expect(await balance(b.hh)).toBe(2800)
    expect(await q(`select 1 from public.deductions where walker_id = $1`, [walker])).toHaveLength(0)
    expect(await q(`select 1 from public.strikes where walker_id = $1`, [walker])).toHaveLength(0)
    // No payout line is ever made for a cancelled walk; the walker is told.
    const notes = (await outboxRows('weather_hold')).filter((n) => n.data.hold_id === holdId)
    expect(notes.map((n) => n.user_id).sort()).toEqual([a.owner, b.owner, walker].sort())
    expect(notes[0]!.data.start).toMatch(/at 8:00 AM$/)
    expect(await q(`select kind from public.admin_tasks where weather_hold_id = $1`, [holdId])).toEqual([{ kind: 'weather_hold' }])
    expect((await audits('weather_hold', holdId))[0]).toMatchObject({ actor_id: admin, action: 'declare_weather_hold', reason: form.reason })
    const listed = (await loadHolds(admin)).find((h) => h.id === holdId)!
    expect(listed).toMatchObject({ active: true, cancelled: 2, creditedCents: 5600 })
  })

  it('a hold for some ZIP codes cancels only walks there', async () => {
    const d = dayFromToday(5)
    const here = await newOwner('45409', 'Zed')
    const there = await newOwner('45419', 'Yan')
    const inZip = await shiftAt(here.hh, here.dog, at(d, '09:00'))
    const outZip = await shiftAt(there.hh, there.dog, at(d, '09:00'))
    signIn(admin)
    const bad = await declareWeatherHold({ starts: `${d}T08:00`, ends: `${d}T12:00`, reason: 'Flooding', zips: '4540' })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.fields?.zips).toBeTruthy()
    expect(await declareWeatherHold({ starts: `${d}T08:00`, ends: `${d}T12:00`, reason: 'Flooding on Far Hills', zips: '45409' })).toMatchObject({ ok: true, data: { cancelled: 1 } })
    expect((await state(inZip)).state).toBe('cancelled')
    expect((await state(outZip)).state).toBe('open')
  })

  it('needs a reason and a range that ends after it starts', async () => {
    signIn(admin)
    const noReason = await declareWeatherHold({ starts: `${day}T13:00`, ends: `${day}T14:00`, reason: '' })
    expect(noReason.ok).toBe(false)
    if (!noReason.ok) expect(noReason.fields?.reason).toBeTruthy()
    const backwards = await declareWeatherHold({ starts: `${day}T14:00`, ends: `${day}T13:00`, reason: 'Storm' })
    expect(backwards.ok).toBe(false)
    if (!backwards.ok) expect(backwards.fields?.ends).toBeTruthy()
  })

  it('releases inside a hold are free; outside its ZIP codes they are not', async () => {
    const d = dayFromToday(0)
    const o = await newOwner('45419', 'Rel')
    const start = new Date(Date.now() + 5 * 3_600_000)
    const s1 = await shiftAt(o.hh, o.dog, start)
    const s2 = await shiftAt(o.hh, o.dog, new Date(start.getTime() + 3_600_000))
    const w = await newWalker({ first: 'Rel' })
    await claimAs(w, s1)
    await claimAs(w, s2)
    // A hold declared without the sweep (as if the walk came in after): only the release rule is under test.
    const hold = (
      await q(`insert into public.weather_holds (starts_at, ends_at, reason, zips) values ($1, $2, 'Wind', '{45419}') returning id`, [new Date(start.getTime() - 60_000), new Date(start.getTime() + 60_000)])
    )[0].id
    expect(await withUser(w, (c) => rpc(c, 'release_shift', [s1, 'schedule']))).toMatchObject({ ok: true, data: { penalized: false } })
    expect(await withUser(w, (c) => rpc(c, 'release_shift', [s2, 'schedule']))).toMatchObject({ ok: true, data: { penalized: true } })
    await q(`update public.weather_holds set lifted_at = now() where id = $1`, [hold])
    void d
  })

  it('the sweep cancels walks booked into an active hold; lifting it stops further cancellations', async () => {
    const d = dayFromToday(6)
    const o = await newOwner('45419', 'Late')
    signIn(admin)
    const r = await declareWeatherHold({ starts: `${d}T06:00`, ends: `${d}T20:00`, reason: 'Heat advisory' })
    if (!r.ok) throw new Error(r.message)
    const holdId = r.data!.holdId
    const late = await shiftAt(o.hh, o.dog, at(d, '10:00'))
    expect(await runWeatherSweep()).toMatchObject({ cancelled: 1, credited_cents: 2800 })
    expect((await state(late)).state).toBe('cancelled')

    expect((await liftWeatherHold({ holdId, reason: '' })).ok).toBe(false)
    expect(await liftWeatherHold({ holdId, reason: 'Cooler than forecast' })).toEqual({ ok: true })
    const after = await shiftAt(o.hh, o.dog, at(d, '11:00'))
    expect(await runWeatherSweep()).toMatchObject({ cancelled: 0 })
    expect((await state(after)).state).toBe('open')
    expect(await liftWeatherHold({ holdId, reason: 'Again' })).toMatchObject({ ok: false })
    expect((await loadHolds(admin)).find((h) => h.id === holdId)).toMatchObject({ active: false, liftReason: 'Cooler than forecast' })
  })

  it('the cron route needs the secret', async () => {
    expect((await cron.GET(new Request('http://localhost/api/cron/weather'))).status).toBe(401)
    const ok = await cron.POST(new Request('http://localhost/api/cron/weather', { method: 'POST', headers: { authorization: 'Bearer test-cron-secret-0123456789' } }))
    expect(ok.status).toBe(200)
  })
})

describe('O-18 / P-19 the owner chooses', () => {
  async function heldWalk(name: string, paid: boolean) {
    const d = dayFromToday(7)
    const o = await newOwner('45419', name)
    const order = paid ? await paidOrder(o.hh) : null
    const s = await shiftAt(o.hh, o.dog, at(d, '09:00'), order ? { order_id: order } : {})
    signIn(admin)
    const r = await declareWeatherHold({ starts: `${d}T08:30`, ends: `${d}T09:30`, reason: `Storm for ${name}` })
    if (!r.ok) throw new Error(r.message)
    return { ...o, shift: s, order }
  }

  it('keeps the credit by choice, and shows the hold and its options', async () => {
    const w = await heldWalk('Cara', true)
    signIn(w.owner)
    const view = await loadHoldChoice({ userId: w.owner, role: 'owner', status: 'active', firstName: 'Cara', email: null }, w.shift, await getConfig())
    expect(view).toMatchObject({ canChoose: true, priceCents: 2800, refundableCents: 2800, creditBalanceCents: 2800, choice: null })
    expect(view!.hold.reason).toBe('Storm for Cara')
    expect(view!.times.length).toBeGreaterThan(0)
    expect(await chooseWeatherOption({ shiftId: w.shift, choice: 'credit' })).toMatchObject({ ok: true, choice: 'credit' })
    expect(await balance(w.hh)).toBe(2800)
    expect(await chooseWeatherOption({ shiftId: w.shift, choice: 'refund' })).toMatchObject({ ok: false, code: 'ALREADY_CHOSEN' })
  })

  it('refunds to the card: the credit goes back to the card and nothing is charged', async () => {
    const w = await heldWalk('Dee', true)
    signIn(w.owner)
    const pi = (await q(`select stripe_payment_intent_id from public.orders where id = $1`, [w.order]))[0].stripe_payment_intent_id
    expect(await chooseWeatherOption({ shiftId: w.shift, choice: 'refund' })).toMatchObject({ ok: true, choice: 'refund', refundCents: 2800 })
    expect(await balance(w.hh)).toBe(0)
    expect((fakeStripe().intents.get(pi) as unknown as { refunded: number }).refunded).toBe(2800)
    expect(await q(`select amount_cents, reason from public.refunds where order_id = $1`, [w.order])).toEqual([{ amount_cents: 2800, reason: 'Weather hold' }])
    expect((await q(`select status from public.orders where id = $1`, [w.order]))[0].status).toBe('refunded')
  })

  it('a walk paid with credit cannot go to a card, so it stays as credit', async () => {
    const w = await heldWalk('Eve', false)
    signIn(w.owner)
    expect(await chooseWeatherOption({ shiftId: w.shift, choice: 'refund' })).toMatchObject({ ok: false, code: 'NOTHING_TO_REFUND' })
    expect(await balance(w.hh)).toBe(2800)
  })

  it('reschedules to an offered time, paid from the credit, at the same price', async () => {
    const w = await heldWalk('Fay', true)
    signIn(w.owner)
    const view = await loadHoldChoice({ userId: w.owner, role: 'owner', status: 'active', firstName: 'Fay', email: null }, w.shift, await getConfig())
    const pick = view!.times[0]!.start
    const r = await chooseWeatherOption({ shiftId: w.shift, choice: 'reschedule', start: pick })
    expect(r).toMatchObject({ ok: true, choice: 'reschedule' })
    if (!r.ok) return
    const n = (await q(`select state, scheduled_start, customer_price_cents, rescheduled_from, order_id, posted_pay_cents from public.shifts where id = $1`, [r.newShiftId]))[0]
    expect(n).toMatchObject({ state: 'open', customer_price_cents: 2800, rescheduled_from: w.shift })
    expect(new Date(n.scheduled_start).toISOString()).toBe(pick)
    expect(n.posted_pay_cents).toBeGreaterThan(0)
    expect((await q(`select status, card_cents, credit_applied_cents from public.orders where id = $1`, [n.order_id]))[0]).toEqual({ status: 'paid', card_cents: 0, credit_applied_cents: 2800 })
    expect(await balance(w.hh)).toBe(0)
    const view2 = await loadHoldChoice({ userId: w.owner, role: 'owner', status: 'active', firstName: 'Fay', email: null }, w.shift, await getConfig())
    expect(view2).toMatchObject({ canChoose: false, choice: { kind: 'reschedule', newShiftId: r.newShiftId } })
  })

  it('after 24 hours the credit is the default and no other choice is taken; other owners cannot choose for this walk', async () => {
    const w = await heldWalk('Gil', true)
    const stranger = await newOwner('45419', 'Hal')
    signIn(stranger.owner)
    expect(await chooseWeatherOption({ shiftId: w.shift, choice: 'refund' })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    await q(`update public.shifts set cancelled_at = now() - interval '25 hours' where id = $1`, [w.shift])
    signIn(w.owner)
    expect(await chooseWeatherOption({ shiftId: w.shift, choice: 'refund' })).toMatchObject({ ok: false, code: 'TOO_LATE' })
    expect(await balance(w.hh)).toBe(2800)
    const view = await loadHoldChoice({ userId: w.owner, role: 'owner', status: 'active', firstName: 'Gil', email: null }, w.shift, await getConfig())
    expect(view).toMatchObject({ canChoose: false, choice: null })
  })
})

