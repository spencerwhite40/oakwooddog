import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.2.3' }),
}))
class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

process.env.DEV_AUTH = '1'
process.env.ACCESS_KEY = Buffer.alloc(32, 7).toString('base64')
process.env.LOCAL_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'opc-intake-'))

const { db } = await import('@/lib/db')
const { resetEnv } = await import('@/lib/env')
const { clearConfigCache } = await import('@/lib/config')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { loadOwnerHome } = await import('@/lib/owner')
const { loadIntake, saveIntakeStep, loadHousehold, saveHouseholdDetails } = await import('@/server/intake')
const { addQuickDog, setDogArchived } = await import('@/server/dogs')
const { saveIntakeStepAction } = await import('@/server/intakeActions')
const { MAX_ACTIVE_DOGS } = await import('@opc/core/schemas')

const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows
let n = 0
async function owner() {
  const email = `intake-${++n}-${Date.now()}@example.test`
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Ann","role":"owner"}') returning id`, [email]))[0].id as string
  const hh = (await q(`select id from public.households where owner_id = $1`, [id]))[0].id as string
  return { id, hh, session: { userId: id, role: 'owner' as const, status: 'active' as const, email, firstName: 'Ann' } }
}

const household = {
  firstName: 'Ann',
  lastName: 'Lee',
  phone: '(937) 555-0101',
  address1: '112 Far Hills Ave',
  city: 'Oakwood',
  state: 'oh',
  zip: '45409',
  emergencyContactName: 'Sam Lee',
  emergencyContactPhone: '937-555-0102',
}
const pet = (name: string, weightLb: number) => ({ name, breed: 'Mixed', sex: 'female', neutered: true, birthDate: '2020-04-01', weightLb })
const health = (id: string) => ({ id, vetName: 'Oakwood Vet', vetPhone: '9375550199', vaccinesCurrent: true, vaccineExpiry: '2027-06-01', medications: '', allergies: 'Chicken' })
const behavior = (id: string) => ({
  id,
  biteHistory: false,
  reactiveTo: ['squirrels'],
  leashBehavior: 'pulls',
  recall: 'fair',
  goodWithDogs: 'yes',
  goodWithPeople: 'yes',
  goodWithKids: 'unsure',
  escapeRisk: false,
  eatsThingsOutside: true,
  treatsAllowed: true,
})
const agreements = { service_terms: true, cancellation_policy: true, emergency_vet: true, photo_location: true }

beforeAll(() => {
  delete process.env.MAPBOX_TOKEN
  resetEnv()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('intake wizard (WP-2.3)', () => {
  it('completes the six steps for two dogs, with a resume in the middle', async () => {
    const o = await owner()
    const s1 = await saveIntakeStep(o.id, 1, household)
    expect(s1).toMatchObject({ ok: true, progress: { completed: [1], step: 2 }, area: { kind: 'inside' } })
    const s2 = await saveIntakeStep(o.id, 2, { dogs: [pet('Biscuit', 18), pet('Moose', 95)] })
    expect(s2.ok).toBe(true)

    // Leave and come back: the wizard resumes at the first open step with what was saved.
    const resumed = await loadIntake(o.id)
    expect(resumed?.progress).toMatchObject({ step: 4, completed: [1, 2], completedAt: null })
    expect(resumed?.household).toMatchObject({ firstName: 'Ann', state: 'OH', phone: '9375550101', area: { kind: 'inside' } })
    const dogs = resumed!.dogs
    expect(dogs.map((d) => [d.name, d.sizeClass])).toEqual([
      ['Biscuit', 'small'],
      ['Moose', 'giant'],
    ])

    // Photos and home access are no longer sign-up steps: photos are optional, access is asked at booking.

    const emergency = { emergencyVetAuthorized: true, emergencyVetLimitCents: 50000 }
    expect(await saveIntakeStep(o.id, 4, { dogs: dogs.map((d) => health(d.id)), emergency })).toMatchObject({ ok: true })
    expect(await saveIntakeStep(o.id, 5, { dogs: dogs.map((d) => behavior(d.id)) })).toMatchObject({ ok: true })
    expect(
      await saveIntakeStep(o.id, 6, {
        preferredService: 'walk30',
        preferredTimes: 'Weekday mornings',
        routePreferences: 'Shady streets',
        otherPetsNotes: 'One cat, stays upstairs',
        dogs: [{ id: dogs[0]!.id, pottyNotes: 'Goes fast', specialInstructions: 'Wipe paws' }],
      }),
    ).toMatchObject({ ok: true })

    // Resume again before the last step.
    expect((await loadIntake(o.id))?.progress).toMatchObject({ step: 8, completed: [1, 2, 4, 5, 6], completedAt: null })
    const done = await saveIntakeStep(o.id, 8, agreements)
    expect(done).toMatchObject({ ok: true, progress: { step: 8, completed: [1, 2, 4, 5, 6, 8] } })
    expect(done.ok && done.progress.completedAt).toBeTruthy()

    const row = (await q(`select * from public.intake_progress where household_id = $1`, [o.hh]))[0]
    expect(row.completed_at).not.toBeNull()
    expect(row.agreements_accepted_at).not.toBeNull()
    for (const k of Object.keys(agreements)) expect(row.agreement_versions[k]).toMatchObject({ version: 1 })
    expect(row.agreement_versions.photo_location.doc).toBe('privacy')

    const h = (await q(`select * from public.households where id = $1`, [o.hh]))[0]
    expect(h).toMatchObject({ emergency_vet_authorized: true, emergency_vet_limit_cents: 50000, preferred_service: 'walk30', zip: '45409' })
    const d0 = (await q(`select * from public.dogs where id = $1`, [dogs[0]!.id]))[0]
    expect(d0).toMatchObject({ vet_name: 'Oakwood Vet', leash_behavior: 'pulls', reactive_to: ['squirrels'], potty_notes: 'Goes fast', good_with_kids: 'unsure' })
    expect((await q(`select other_pets_notes from public.home_access where household_id = $1`, [o.hh]))[0].other_pets_notes).toBe('One cat, stays upstairs')

    // O-01 reads the same row: the profile shows as finished.
    expect((await loadOwnerHome(o.session))?.intake.completedAt).not.toBeNull()
  })

  it('refuses a step with a required field missing, and does not count it', async () => {
    const o = await owner()
    const r = await saveIntakeStep(o.id, 1, { ...household, zip: '' })
    expect(r).toMatchObject({ ok: false, code: 'INVALID_INPUT', errors: { zip: expect.any(String) } })
    expect((await loadIntake(o.id))?.progress.completed).toEqual([])

    expect(await saveIntakeStep(o.id, 2, { dogs: [] })).toMatchObject({ ok: false, errors: { dogs: 'Add at least one dog' } })
    const noWeight = await saveIntakeStep(o.id, 2, { dogs: [{ ...pet('Pip', 10), weightLb: '' }] })
    expect(noWeight).toMatchObject({ ok: false, errors: { 'dogs.0.weightLb': expect.any(String) } })

    expect(await saveIntakeStep(o.id, 2, { dogs: [pet('Pip', 10), pet('Rex', 40)] })).toMatchObject({ ok: true })
    const dogs = (await loadIntake(o.id))!.dogs
    // A missing leash answer, then a bite history without details.
    const { leashBehavior: _, ...noLeash } = behavior(dogs[0]!.id)
    expect(await saveIntakeStep(o.id, 5, { dogs: [noLeash, behavior(dogs[1]!.id)] })).toMatchObject({
      ok: false,
      errors: { 'dogs.0.leashBehavior': expect.any(String) },
    })
    expect(await saveIntakeStep(o.id, 5, { dogs: [{ ...behavior(dogs[0]!.id), biteHistory: true }, behavior(dogs[1]!.id)] })).toMatchObject({
      ok: false,
      errors: { 'dogs.0.biteDetails': expect.any(String) },
    })
    // Leaving a dog out is refused too.
    expect(await saveIntakeStep(o.id, 5, { dogs: [behavior(dogs[0]!.id)] })).toMatchObject({ ok: false, message: 'Fill this in for each of your dogs.' })
    expect(await saveIntakeStep(o.id, 4, { dogs: dogs.map((d) => ({ ...health(d.id), vaccineExpiry: null })), emergency: { emergencyVetAuthorized: false, emergencyVetLimitCents: 0 } })).toMatchObject({
      ok: false,
      errors: { 'dogs.0.vaccineExpiry': expect.any(String) },
    })
    expect(await saveIntakeStep(o.id, 4, { dogs: dogs.map((d) => health(d.id)), emergency: { emergencyVetAuthorized: true, emergencyVetLimitCents: 0 } })).toMatchObject({
      ok: false,
      errors: { 'emergency.emergencyVetLimitCents': expect.any(String) },
    })
    expect(await saveIntakeStep(o.id, 8, { ...agreements, emergency_vet: false })).toMatchObject({ ok: false, errors: { emergency_vet: expect.any(String) } })

    expect((await loadIntake(o.id))?.progress).toMatchObject({ completed: [2], completedAt: null })
  })

  it('a new or restored dog reopens the per-dog steps; the household limit holds', async () => {
    const o = await owner()
    await saveIntakeStep(o.id, 1, household)
    await saveIntakeStep(o.id, 2, { dogs: [pet('Biscuit', 18)] })
    const [d] = (await loadIntake(o.id))!.dogs
    await saveIntakeStep(o.id, 4, { dogs: [health(d!.id)], emergency: { emergencyVetAuthorized: false, emergencyVetLimitCents: 0 } })
    await saveIntakeStep(o.id, 5, { dogs: [behavior(d!.id)] })
    await saveIntakeStep(o.id, 6, {})
    const done = await saveIntakeStep(o.id, 8, agreements)
    expect(done.ok && done.progress.completedAt).toBeTruthy()

    const added = await addQuickDog(o.id, { name: 'Pepper', weightLb: '55', birthDate: '2023-01-15' })
    expect(added.ok).toBe(true)
    const p = (await loadIntake(o.id))!.progress
    expect(p.completedAt).toBeNull()
    expect(p.completed).toEqual([1, 6, 8])
    expect((await loadIntake(o.id))!.dogs.find((x) => x.name === 'Pepper')?.sizeClass).toBe('large')

    // Archiving the new dog closes the steps again.
    await setDogArchived(o.id, added.ok ? added.data.id : '', true)
    expect((await loadIntake(o.id))!.progress.completedAt).not.toBeNull()

    for (let i = 1; i < MAX_ACTIVE_DOGS; i++) expect((await addQuickDog(o.id, { name: `Dog ${i}`, weightLb: 10, birthDate: '2021-01-01' })).ok).toBe(true)
    expect(await addQuickDog(o.id, { name: 'One more', weightLb: 10, birthDate: '2021-01-01' })).toMatchObject({ ok: false, code: 'DOG_LIMIT' })
    expect(await setDogArchived(o.id, added.ok ? added.data.id : '', false)).toMatchObject({ ok: false, code: 'DOG_LIMIT' })
    expect(await saveIntakeStep(o.id, 2, { dogs: [pet('Extra', 10)] })).toMatchObject({ ok: false, code: 'DOG_LIMIT' })
    expect((await q(`select count(*)::int n from public.dogs where household_id = $1 and not archived`, [o.hh]))[0].n).toBe(MAX_ACTIVE_DOGS)
  })

  it('cannot write another household\'s dog', async () => {
    const a = await owner()
    const b = await owner()
    await saveIntakeStep(a.id, 2, { dogs: [pet('Mine', 20)] })
    const [d] = (await loadIntake(a.id))!.dogs
    const r = await saveIntakeStep(b.id, 2, { dogs: [{ ...pet('Stolen', 20), id: d!.id }] })
    expect(r.ok).toBe(false)
    expect((await q(`select name from public.dogs where id = $1`, [d!.id]))[0].name).toBe('Mine')
    expect(await saveIntakeStep(b.id, 5, { dogs: [behavior(d!.id)] })).toMatchObject({ ok: false })
  })

  it('Oakwood homes only: an address on the city list is placed from it, anything else is refused', async () => {
    const o = await owner()
    const r = await saveIntakeStep(o.id, 1, { ...household, address1: '112 far hills avenue', city: 'Dayton', zip: '45419' })
    expect(r).toMatchObject({ ok: true, area: { kind: 'inside' } })
    // Saved in the list's own spelling, with its ZIP and map point.
    expect((await q(`select address1, city, zip, lat, lng, in_service_area from public.households where id = $1`, [o.hh]))[0]).toEqual({
      address1: '112 Far Hills Ave',
      city: 'Oakwood',
      zip: '45409',
      lat: 39.731423,
      lng: -84.182457,
      in_service_area: true,
    })
    const away = await saveHouseholdDetails(o.id, { ...household, address1: '9 Faraway Rd', city: 'Dayton' })
    expect(away).toMatchObject({ ok: false, errors: { address1: expect.stringMatching(/City of Oakwood only/) } })
    expect((await q(`select address1 from public.households where id = $1`, [o.hh]))[0].address1).toBe('112 Far Hills Ave')
  })

  it('with Oakwood-only off, a far address gets the out-of-area fee, never a refusal', async () => {
    process.env.MAPBOX_TOKEN = 'test-token'
    resetEnv()
    await q(
      `insert into public.config (key, value) values ('service', '{"centerLat":null,"centerLng":null,"oakwoodRadiusMiles":1.5,"oakwoodOnly":false}')
       on conflict (key) do update set value = excluded.value`,
    )
    clearConfigCache()
    const at: [number, number] = [-84.5, 39.9]
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: at } }] }), { status: 200 }))
    try {
      const o = await owner()
      expect(await saveIntakeStep(o.id, 1, household)).toMatchObject({ ok: true, area: { kind: 'inside' } })
      // Upcoming walks go to admin when the address changes.
      const svc = (await q(`select id from public.services where code = 'walk30'`))[0].id
      const dog = (await q(`insert into public.dogs (household_id, name) values ($1, 'Biscuit') returning id`, [o.hh]))[0].id
      await q(
        `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents)
         values ($1, $2, 'one_off', now() + interval '3 days', 30, 40, array[$3::uuid], 1, 'small', 2800)`,
        [o.hh, svc, dog],
      )
      const moved = await saveHouseholdDetails(o.id, { ...household, address1: '9 Faraway Rd', city: 'Dayton' })
      expect(moved).toMatchObject({ ok: true, area: { kind: 'outside', feeCents: expect.any(Number) }, addressChanged: true })
      expect((await loadHousehold(o.id))?.household.area.kind).toBe('outside')
      expect((await q(`select kind from public.admin_tasks where household_id = $1`, [o.hh])).map((r) => r.kind)).toEqual(['address_change'])

      // Saving the same address again does not geocode or open another task.
      expect(await saveHouseholdDetails(o.id, { ...household, address1: '9 Faraway Rd', city: 'Dayton' })).toMatchObject({ ok: true, addressChanged: false })
      expect((await q(`select count(*)::int n from public.admin_tasks where household_id = $1`, [o.hh]))[0].n).toBe(1)
    } finally {
      vi.unstubAllGlobals()
      await q(`delete from public.config where key = 'service'`)
      clearConfigCache()
      delete process.env.MAPBOX_TOKEN
      resetEnv()
    }
  })

  it('the step action needs an owner session', async () => {
    const o = await owner()
    jar.clear()
    await expect(saveIntakeStepAction(1, household)).rejects.toThrow(/redirect \/signin/)
    jar.set(DEV_COOKIE, signDev(o.id))
    expect(await saveIntakeStepAction(1, household)).toMatchObject({ ok: true })
    const w = (await q(`insert into auth.users (email, raw_user_meta_data) values ('walker-intake@example.test', '{"role":"walker"}') returning id`))[0].id
    jar.set(DEV_COOKIE, signDev(w))
    await expect(saveIntakeStepAction(1, household)).rejects.toThrow(/redirect \/walker/)
    jar.clear()
  })
})
