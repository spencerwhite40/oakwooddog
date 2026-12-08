import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.2.4' }),
}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`) } }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

process.env.DEV_AUTH = '1'
process.env.LOCAL_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'opc-dogs-'))

const { db } = await import('@/lib/db')
const { resetEnv } = await import('@/lib/env')
const { addQuickDog, loadDogProfile, loadDogsPage, setDogArchived, updateDogSection } = await import('@/server/dogs')
const { loadIntake, saveHouseholdCare } = await import('@/server/intake')

const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows
let n = 0
async function owner() {
  const email = `dogs-${++n}-${Date.now()}@example.test`
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Ann","role":"owner"}') returning id`, [email]))[0].id as string
  const hh = (await q(`select id from public.households where owner_id = $1`, [id]))[0].id as string
  return { id, hh }
}
async function newDog(uid: string, name = 'Biscuit', weightLb = 18) {
  const r = await addQuickDog(uid, { name, weightLb, birthDate: '2021-03-01' })
  if (!r.ok) throw new Error(r.message)
  return r.data.id
}
const dogSteps = async (hh: string, dogId: string) =>
  ((await q(`select dog_steps -> $2::text as s from public.intake_progress where household_id = $1`, [hh, dogId]))[0]?.s ?? []) as number[]

beforeAll(() => {
  delete process.env.MAPBOX_TOKEN
  resetEnv()
})

describe('dog profiles (O-08, O-09, P-10)', () => {
  it('P-10 adds a dog with a size derived from weight, and O-08 lists it with flags', async () => {
    const o = await owner()
    const bad = await addQuickDog(o.id, { name: '', weightLb: 0, birthDate: '' })
    expect(bad).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(Object.keys((bad as { errors: object }).errors)).toEqual(expect.arrayContaining(['name', 'weightLb']))

    const id = await newDog(o.id, 'Moose', 95)
    const page = await loadDogsPage(o.id)
    expect(page!.active).toHaveLength(1)
    expect(page!.active[0]).toMatchObject({ dog: { id, name: 'Moose', sizeClass: 'giant' }, photoCount: 0, vaccinesOk: false, medicalNotes: false })

    const saved = await updateDogSection(o.id, id, 'health', { vetName: 'Oakwood Vet', vetPhone: '9375550199', vaccinesCurrent: true, vaccineExpiry: '2099-01-01', medications: 'Half a pill at night' })
    expect(saved.ok).toBe(true)
    await q(`insert into public.dog_files (dog_id, kind, path) values ($1, 'vaccine_record', $2)`, [id, `${o.hh}/${id}/${crypto.randomUUID()}.pdf`])
    const after = await loadDogsPage(o.id)
    expect(after!.active[0]).toMatchObject({ vaccinesOk: true, hasVaccineRecord: true, medicalNotes: true })
  })

  it('O-09 saves each section, derives size read-only, and marks that intake step for the dog', async () => {
    const o = await owner()
    const id = await newDog(o.id)
    const basics = await updateDogSection(o.id, id, 'basics', { name: 'Biscuit', breed: 'Beagle', sex: 'male', neutered: true, birthDate: '2021-03-01', weightLb: 55, sizeClass: 'small' })
    expect(basics.ok).toBe(true)
    const dog = (await q(`select breed, weight_lb, size_class from public.dogs where id = $1`, [id]))[0]
    // The size follows the weight, whatever the client sends.
    expect(dog).toMatchObject({ breed: 'Beagle', size_class: 'large' })
    expect(await dogSteps(o.hh, id)).toContain(2)

    const behavior = await updateDogSection(o.id, id, 'behavior', { biteHistory: true, reactiveTo: [], leashBehavior: 'loose', recall: 'good', goodWithDogs: 'yes', goodWithPeople: 'yes', goodWithKids: 'yes', escapeRisk: false, eatsThingsOutside: false, treatsAllowed: true })
    expect(behavior).toMatchObject({ ok: false, code: 'INVALID_INPUT', errors: { biteDetails: expect.any(String) } })
    const behaved = await updateDogSection(o.id, id, 'behavior', { biteHistory: false, reactiveTo: ['bikes'], leashBehavior: 'loose', recall: 'good', goodWithDogs: 'yes', goodWithPeople: 'unsure', goodWithKids: 'no', escapeRisk: false, eatsThingsOutside: false, treatsAllowed: true })
    expect(behaved.ok).toBe(true)
    expect(await dogSteps(o.hh, id)).toEqual(expect.arrayContaining([2, 5]))

    const care = await updateDogSection(o.id, id, 'care', { pottyNotes: 'Likes the corner by the oak', specialInstructions: 'Wipe paws' })
    expect(care.ok).toBe(true)
    const profile = await loadDogProfile(o.id, id)
    expect(profile!.dog).toMatchObject({ pottyNotes: 'Likes the corner by the oak', reactiveTo: ['bikes'], goodWithPeople: 'unsure' })
  })

  it("refuses to read or change another household's dog, and keeps archived dogs read-only", async () => {
    const a = await owner()
    const b = await owner()
    const id = await newDog(a.id)
    expect(await loadDogProfile(b.id, id)).toBeNull()
    expect(await loadDogProfile(b.id, 'not-a-uuid')).toBeNull()
    expect(await updateDogSection(b.id, id, 'care', { pottyNotes: 'x' })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await setDogArchived(b.id, id, true)).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect((await q(`select potty_notes, archived from public.dogs where id = $1`, [id]))[0]).toMatchObject({ potty_notes: null, archived: false })

    expect((await setDogArchived(a.id, id, true)).ok).toBe(true)
    const page = await loadDogsPage(a.id)
    expect(page!.active).toHaveLength(0)
    expect(page!.archived.map((d) => d.id)).toEqual([id])
    expect(await updateDogSection(a.id, id, 'care', { pottyNotes: 'x' })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect((await loadDogProfile(a.id, id))!.dog.archived).toBe(true)
    expect((await setDogArchived(a.id, id, false)).ok).toBe(true)
    expect((await loadDogsPage(a.id))!.active).toHaveLength(1)
  })

  it('walk history reads shifts that include the dog, and is empty for a dog with none', async () => {
    const o = await owner()
    const walked = await newDog(o.id, 'Biscuit')
    const other = await newDog(o.id, 'Moose', 70)
    const svc = (await q(`select id from public.services where code = 'walk30'`))[0].id
    await q(
      `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents)
       values ($1, $2, 'one_off', now() + interval '2 days', 30, 40, array[$3::uuid], 1, 'small', 2800)`,
      [o.hh, svc, walked],
    )
    const p = await loadDogProfile(o.id, walked)
    expect(p!.history).toHaveLength(1)
    expect(p!.history[0]).toMatchObject({ state: 'open', serviceName: expect.any(String), walkerFirstName: null })
    expect((await loadDogProfile(o.id, other))!.history).toEqual([])
  })

  it('O-14 sets one vet for every active dog and the emergency vet limit', async () => {
    const o = await owner()
    const a = await newDog(o.id, 'Biscuit')
    const b = await newDog(o.id, 'Moose', 70)
    const refused = await saveHouseholdCare(o.id, { vetName: 'Oakwood Vet', emergencyVetAuthorized: true, emergencyVetLimitCents: 0 })
    expect(refused).toMatchObject({ ok: false, errors: { emergencyVetLimitCents: expect.any(String) } })
    const ok = await saveHouseholdCare(o.id, { vetName: 'Oakwood Vet', vetPhone: '(937) 555-0199', preferredContactTimes: 'Text any time', emergencyVetAuthorized: true, emergencyVetLimitCents: 50000 })
    expect(ok.ok).toBe(true)
    const vets = await q(`select vet_name, vet_phone from public.dogs where id = any($1::uuid[])`, [[a, b]])
    expect(vets).toEqual([
      { vet_name: 'Oakwood Vet', vet_phone: '9375550199' },
      { vet_name: 'Oakwood Vet', vet_phone: '9375550199' },
    ])
    const data = await loadIntake(o.id)
    expect(data!.household).toMatchObject({ emergencyVetAuthorized: true, emergencyVetLimitCents: 50000, preferredContactTimes: 'Text any time' })
  })
})
