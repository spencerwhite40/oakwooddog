import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { at, dayFromToday, fd, newWalker, onOrAfter, one, q, redirectOf, signIn, stripe } from './fixtures'

// L1 Owner journey: sign up, intake for two dogs with 3 photos each (uploaded through the real upload route),
// a card, a one-off 30-minute walk and a recurring plan with 2 weekly slots. The fake Stripe charges and the
// created shifts must match quoteVisit. Email verification needs Supabase Auth (staging): under dev auth the
// sign-up goes straight to /app, which is what this checks.

const { resetEnv } = await import('@/lib/env')
const { clearConfigCache, getConfig } = await import('@/lib/config')
const storage = await import('@/lib/storage')
const { getSession } = await import('@/lib/auth')
const { signUpAction } = await import('@/server/authActions')
const { saveIntakeStepAction, requestUploadAction, confirmUploadAction } = await import('@/server/intakeActions')
const { loadIntake } = await import('@/server/intake')
const uploadRoute = await import('@/app/api/files/upload/route')
const { bookOneOff } = await import('@/server/booking')
const { startPlan } = await import('@/server/plans')
const { beginCardSetup, confirmTestCard } = await import('@/server/payments')
const { quoteVisit, addLocalDays } = await import('@opc/core')

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1])
const PDF = new TextEncoder().encode('%PDF-1.4\n%vaccine record\n')

beforeAll(async () => {
  for (let i = 0; i < 4; i++) await newWalker()
  storage.resetFileStore()
  // Geocoding runs through a stubbed Mapbox answer: no network.
  process.env.MAPBOX_TOKEN = 'test-token'
  resetEnv()
  clearConfigCache()
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [-84.1741, 39.7253] } }] }), { status: 200 }))
})
afterAll(() => {
  vi.unstubAllGlobals()
  delete process.env.MAPBOX_TOKEN
  resetEnv()
})

async function upload(dogId: string, kind: 'photo' | 'vaccine_record', bytes: Uint8Array, contentType: string) {
  const r = await requestUploadAction({ dogId, kind, contentType, size: bytes.byteLength })
  if (!r.ok) throw new Error(r.message)
  const res = await uploadRoute.PUT(new Request(new URL(r.data.upload.url, 'http://localhost'), { method: 'PUT', body: bytes as unknown as BodyInit, headers: r.data.upload.headers }))
  expect(res.status).toBe(201)
  const c = await confirmUploadAction({ dogId, kind, path: r.data.path })
  if (!c.ok) throw new Error(c.message)
}

describe('L1 owner journey', () => {
  it('signs up, finishes intake for two dogs, adds a card, books a walk and a plan priced by quoteVisit', async () => {
    const email = `l01-${randomUUID()}@example.test`
    signIn(null)
    const to = await redirectOf(
      signUpAction({}, fd({ firstName: 'Ann', lastName: 'Lee', email, phone: '(937) 555-0101', password: 'a-long-enough-password', terms: 'on' })),
    )
    expect(to).toBe('/app')
    const s = await getSession()
    expect(s).toMatchObject({ role: 'owner', email })
    const session = s as NonNullable<typeof s> & { role: 'owner' }

    // Intake, all eight steps, through the server action the wizard calls.
    const household = {
      firstName: 'Ann',
      lastName: 'Lee',
      phone: '(937) 555-0101',
      address1: '100 Far Hills Ave',
      city: 'Oakwood',
      state: 'OH',
      zip: '45419',
      emergencyContactName: 'Sam Lee',
      emergencyContactPhone: '937-555-0102',
    }
    expect(await saveIntakeStepAction(1, household)).toMatchObject({ ok: true, area: { kind: 'inside' } })
    const pet = (name: string, weightLb: number) => ({ name, breed: 'Mixed', sex: 'female', neutered: true, birthDate: '2020-04-01', weightLb })
    expect(await saveIntakeStepAction(2, { dogs: [pet('Biscuit', 18), pet('Moose', 30)] })).toMatchObject({ ok: true })
    const dogs = (await loadIntake(session.userId))!.dogs
    expect(dogs).toHaveLength(2)
    expect(await saveIntakeStepAction(3, {})).toMatchObject({ ok: false, code: 'PHOTOS_NEEDED' })
    for (const d of dogs) {
      for (let i = 0; i < 3; i++) await upload(d.id, 'photo', JPEG, 'image/jpeg')
      await upload(d.id, 'vaccine_record', PDF, 'application/pdf')
    }
    expect((await one(`select count(*)::int n from public.dog_files where dog_id = any($1) and kind = 'photo'`, [dogs.map((d) => d.id)])).n).toBe(6)
    expect(await saveIntakeStepAction(3, {})).toMatchObject({ ok: true })
    const health = (id: string) => ({ id, vetName: 'Oakwood Vet', vetPhone: '9375550199', vaccinesCurrent: true, vaccineExpiry: '2027-06-01', medications: '', allergies: '' })
    const behavior = (id: string) => ({
      id,
      biteHistory: false,
      reactiveTo: [],
      leashBehavior: 'pulls',
      recall: 'fair',
      goodWithDogs: 'yes',
      goodWithPeople: 'yes',
      escapeRisk: false,
      eatsThingsOutside: false,
      treatsAllowed: true,
    })
    expect(await saveIntakeStepAction(4, { dogs: dogs.map((d) => health(d.id)), emergency: { emergencyVetAuthorized: true, emergencyVetLimitCents: 50000 } })).toMatchObject({ ok: true })
    expect(await saveIntakeStepAction(5, { dogs: dogs.map((d) => behavior(d.id)) })).toMatchObject({ ok: true })
    expect(await saveIntakeStepAction(6, { preferredService: 'walk30' })).toMatchObject({ ok: true })
    expect(await saveIntakeStepAction(7, { method: 'lockbox', secrets: { lockboxCode: '4821' }, leashLocation: 'Hook by the door' })).toMatchObject({ ok: true })
    const done = await saveIntakeStepAction(8, { service_terms: true, cancellation_policy: true, emergency_vet: true, photo_location: true })
    expect(done).toMatchObject({ ok: true, progress: { completed: [1, 2, 3, 4, 5, 6, 7, 8] } })
    // The lockbox code is stored encrypted, never as text.
    const access = await one(`select to_jsonb(h) j from public.home_access h join public.households x on x.id = h.household_id where x.owner_id = $1`, [session.userId])
    expect(JSON.stringify(access.j)).not.toContain('4821')

    // A card, through the same path the billing page uses.
    const si = await beginCardSetup(session)
    expect(si.ok).toBe(true)
    if (!si.ok) return
    expect((await confirmTestCard(session, { setupIntentId: si.data.setupIntentId, number: '4242424242424242', expMonth: 12, expYear: 2034, cvc: '123', makeDefault: true })).ok).toBe(true)

    const cfg = await getConfig()
    const hh = await one(`select id, distance_miles_from_oakwood::float d from public.households where owner_id = $1`, [session.userId])
    const holidays = (await q(`select to_char(date, 'YYYY-MM-DD') d from public.holidays`)).map((r) => r.d as string)

    // One-off 30-minute walk for both dogs, nine days out.
    let day = dayFromToday(9)
    while (holidays.includes(day)) day = addLocalDays(day, 1)
    const start = at(day, '10:00')
    const now = new Date()
    const b = await bookOneOff(session, { service: 'walk30', dogIds: dogs.map((d) => d.id), start: start.toISOString() }, now)
    expect(b.ok).toBe(true)
    if (!b.ok) return
    const expected = quoteVisit({ service: 'walk30', tier: 'one_off', dogCount: 2, start, distanceMiles: hh.d, promotion: null, now, holidays }, cfg)
    expect(expected.ok).toBe(true)
    if (!expected.ok) return
    expect(b.chargedCents).toBe(expected.data.customerPriceCents)
    const order = await one(`select stripe_payment_intent_id pi, card_cents, status from public.orders where id = $1`, [b.orderId])
    expect(order.status).toBe('paid')
    expect(stripe().intents.get(order.pi)).toMatchObject({ amount: expected.data.customerPriceCents, status: 'succeeded' })
    const shift = await one(`select customer_price_cents, dog_count, duration_min, state, scheduled_start from public.shifts where id = $1`, [b.shiftId])
    expect(shift).toMatchObject({ customer_price_cents: expected.data.customerPriceCents, dog_count: 2, duration_min: 30, state: 'open' })
    expect(new Date(shift.scheduled_start).toISOString()).toBe(start.toISOString())

    // A recurring plan with two weekly slots, starting on a Monday at least three days out.
    const monday = onOrAfter(dayFromToday(3), 1)
    const visits = [
      { service: 'walk30', weekday: 1, startLocalTime: '09:00', dogIds: dogs.map((d) => d.id) },
      { service: 'walk30', weekday: 4, startLocalTime: '15:00', dogIds: dogs.map((d) => d.id) },
    ]
    const p = await startPlan(session, { visits, startDate: monday }, now)
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const planShifts = await q(`select customer_price_cents, scheduled_start, tier from public.shifts where order_id = $1 order by scheduled_start`, [p.orderId])
    const starts = (
      [
        [monday, '09:00'],
        [addLocalDays(monday, 3), '15:00'],
      ] as const
    ).map(([d, t]) => at(d, t))
    expect(planShifts.map((x) => new Date(x.scheduled_start).toISOString())).toEqual(starts.map((d) => d.toISOString()))
    let total = 0
    for (const sh of planShifts) {
      const qv = quoteVisit({ service: 'walk30', tier: 'recurring', forPlan: true, dogCount: 2, start: new Date(sh.scheduled_start), distanceMiles: hh.d, promotion: null, now, holidays }, cfg)
      expect(qv.ok).toBe(true)
      if (!qv.ok) return
      expect(sh).toMatchObject({ tier: 'recurring', customer_price_cents: qv.data.customerPriceCents })
      total += qv.data.customerPriceCents
    }
    expect(p.chargedCents).toBe(total)
    const planOrder = await one(`select stripe_payment_intent_id pi from public.orders where id = $1`, [p.orderId])
    expect(stripe().intents.get(planOrder.pi)).toMatchObject({ amount: total, status: 'succeeded' })
  })
})
