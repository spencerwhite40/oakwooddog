import 'server-only'
import {
  MAX_ACTIVE_DOGS,
  dogBasics,
  dogBehavior,
  dogCare,
  dogHealth,
  fieldErrors,
  quickDog,
} from '@opc/core/schemas'
import type { SizeClass } from '@opc/config'
import { withUser, type Tx } from '@/lib/db'
import { householdId } from '@/lib/owner'
import { listFilesFor, type DogFileView } from './files'
import { markDogStep, recomputeProgress } from './intakeProgress'

/** A dog as the owner pages and the wizard see it. Column names never leave the server. */
export type Dog = {
  id: string
  name: string
  breed: string | null
  sex: 'male' | 'female' | null
  neutered: boolean | null
  birthDate: string | null
  weightLb: number | null
  sizeClass: SizeClass | null
  colorMarkings: string | null
  microchip: string | null
  vetName: string | null
  vetPhone: string | null
  vaccinesCurrent: boolean
  vaccineExpiry: string | null
  medications: string | null
  allergies: string | null
  feedingInstructions: string | null
  healthConditions: string | null
  mobilityNotes: string | null
  biteHistory: boolean
  biteDetails: string | null
  reactiveTo: string[]
  leashBehavior: 'loose' | 'pulls' | 'reactive' | null
  recall: 'good' | 'fair' | 'poor' | null
  fearsTriggers: string | null
  goodWithDogs: 'yes' | 'no' | 'unsure' | null
  goodWithPeople: 'yes' | 'no' | 'unsure' | null
  goodWithKids: 'yes' | 'no' | 'unsure' | null
  escapeRisk: boolean
  eatsThingsOutside: boolean
  walkPace: string | null
  pottyNotes: string | null
  treatsAllowed: boolean
  specialInstructions: string | null
  archived: boolean
}

export const DOG_SELECT = `id, name, breed, sex, neutered, to_char(birth_date, 'YYYY-MM-DD') as birth_date, weight_lb, size_class,
  color_markings, microchip, vet_name, vet_phone, vaccines_current, to_char(vaccine_expiry, 'YYYY-MM-DD') as vaccine_expiry,
  medications, allergies, feeding_instructions, health_conditions, mobility_notes, bite_history, bite_details, reactive_to,
  leash_behavior, recall, fears_triggers, good_with_dogs, good_with_people, good_with_kids, escape_risk, eats_things_outside, walk_pace,
  potty_notes, treats_allowed, special_instructions, archived`

export function mapDog(r: any): Dog {
  return {
    id: r.id,
    name: r.name,
    breed: r.breed,
    sex: r.sex,
    neutered: r.neutered,
    birthDate: r.birth_date,
    weightLb: r.weight_lb,
    sizeClass: r.size_class,
    colorMarkings: r.color_markings,
    microchip: r.microchip,
    vetName: r.vet_name,
    vetPhone: r.vet_phone,
    vaccinesCurrent: r.vaccines_current,
    vaccineExpiry: r.vaccine_expiry,
    medications: r.medications,
    allergies: r.allergies,
    feedingInstructions: r.feeding_instructions,
    healthConditions: r.health_conditions,
    mobilityNotes: r.mobility_notes,
    biteHistory: r.bite_history,
    biteDetails: r.bite_details,
    reactiveTo: r.reactive_to ?? [],
    leashBehavior: r.leash_behavior,
    recall: r.recall,
    fearsTriggers: r.fears_triggers,
    goodWithDogs: r.good_with_dogs,
    goodWithPeople: r.good_with_people,
    goodWithKids: r.good_with_kids ?? null,
    escapeRisk: r.escape_risk,
    eatsThingsOutside: r.eats_things_outside,
    walkPace: r.walk_pace,
    pottyNotes: r.potty_notes,
    treatsAllowed: r.treats_allowed,
    specialInstructions: r.special_instructions,
    archived: r.archived,
  }
}

export type DogResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string; errors?: Record<string, string> }

const fail = (code: string, message: string, errors?: Record<string, string>) => ({ ok: false as const, code, message, errors })
const invalid = (errors: Record<string, string>) => fail('INVALID_INPUT', 'Check the highlighted fields.', errors)

/** Active dogs of the owner's household, oldest first. */
export async function activeDogs(c: Tx, hh: string): Promise<Dog[]> {
  return (await c.query(`select ${DOG_SELECT} from public.dogs where household_id = $1 and not archived order by created_at, id`, [hh])).rows.map(mapDog)
}

// ---------- column writers, shared by the wizard and the dog profile ----------

export async function writeBasics(c: Tx, hh: string, d: ReturnType<typeof dogBasics.parse>): Promise<string | null> {
  const args = [d.name, d.breed, d.sex, d.neutered, d.birthDate, d.weightLb, d.colorMarkings, d.microchip]
  if (d.id) {
    const r = await c.query(
      `update public.dogs set name = $3, breed = $4, sex = $5, neutered = $6, birth_date = $7, weight_lb = $8, color_markings = $9, microchip = $10
        where id = $1 and household_id = $2 returning id`,
      [d.id, hh, ...args],
    )
    return r.rows[0]?.id ?? null
  }
  const r = await c.query(
    // clock_timestamp so dogs added in one save keep the order they were entered in.
    `insert into public.dogs (household_id, name, breed, sex, neutered, birth_date, weight_lb, color_markings, microchip, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp()) returning id`,
    [hh, ...args],
  )
  return r.rows[0].id
}

export async function writeHealth(c: Tx, hh: string, d: ReturnType<typeof dogHealth.parse>): Promise<boolean> {
  const r = await c.query(
    `update public.dogs set vet_name = $3, vet_phone = $4, vaccines_current = $5, vaccine_expiry = $6, medications = $7, allergies = $8,
            feeding_instructions = $9, health_conditions = $10, mobility_notes = $11
      where id = $1 and household_id = $2 and not archived`,
    [d.id, hh, d.vetName, d.vetPhone, d.vaccinesCurrent, d.vaccineExpiry ?? null, d.medications, d.allergies, d.feedingInstructions, d.healthConditions, d.mobilityNotes],
  )
  return r.rowCount === 1
}

export async function writeBehavior(c: Tx, hh: string, d: ReturnType<typeof dogBehavior.parse>): Promise<boolean> {
  const r = await c.query(
    `update public.dogs set bite_history = $3, bite_details = $4, reactive_to = $5, leash_behavior = $6, recall = $7, fears_triggers = $8,
            good_with_dogs = $9, good_with_people = $10, escape_risk = $11, eats_things_outside = $12, walk_pace = $13, treats_allowed = $14,
            good_with_kids = coalesce($15, good_with_kids)
      where id = $1 and household_id = $2 and not archived`,
    [
      d.id,
      hh,
      d.biteHistory,
      d.biteHistory ? d.biteDetails : null,
      d.reactiveTo,
      d.leashBehavior,
      d.recall,
      d.fearsTriggers,
      d.goodWithDogs,
      d.goodWithPeople,
      d.escapeRisk,
      d.eatsThingsOutside,
      d.walkPace,
      d.treatsAllowed,
      d.goodWithKids ?? null,
    ],
  )
  return r.rowCount === 1
}

export async function writeCare(c: Tx, hh: string, d: ReturnType<typeof dogCare.parse>): Promise<boolean> {
  const r = await c.query(`update public.dogs set potty_notes = $3, special_instructions = $4 where id = $1 and household_id = $2 and not archived`, [
    d.id,
    hh,
    d.pottyNotes,
    d.specialInstructions,
  ])
  return r.rowCount === 1
}

async function countActive(c: Tx, hh: string): Promise<number> {
  return (await c.query(`select count(*)::int n from public.dogs where household_id = $1 and not archived`, [hh])).rows[0].n
}

// ---------- O-08 list ----------

export type DogCard = {
  dog: Dog
  photoUrl: string | null
  photoCount: number
  hasVaccineRecord: boolean
  vaccinesOk: boolean
  medicalNotes: boolean
}

export type DogsPage = { active: DogCard[]; archived: Dog[]; limit: number }

function vaccinesOk(d: Dog, hasRecord: boolean, today = new Date().toISOString().slice(0, 10)) {
  return d.vaccinesCurrent && hasRecord && (!d.vaccineExpiry || d.vaccineExpiry >= today)
}

export async function loadDogsPage(uid: string): Promise<DogsPage | null> {
  const rows = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return null
    const dogs = (await c.query(`select ${DOG_SELECT} from public.dogs where household_id = $1 order by archived, created_at, id`, [hh])).rows.map(mapDog)
    return { dogs }
  })
  if (!rows) return null
  const active = rows.dogs.filter((d) => !d.archived)
  const files = await listFilesFor(uid, active.map((d) => d.id))
  return {
    limit: MAX_ACTIVE_DOGS,
    archived: rows.dogs.filter((d) => d.archived),
    active: active.map((dog) => {
      const mine = files.filter((f) => f.dogId === dog.id)
      const photos = mine.filter((f) => f.kind === 'photo')
      const record = mine.some((f) => f.kind === 'vaccine_record')
      return {
        dog,
        photoUrl: photos[0]?.url ?? null,
        photoCount: photos.length,
        hasVaccineRecord: record,
        vaccinesOk: vaccinesOk(dog, record),
        medicalNotes: Boolean(dog.medications || dog.allergies || dog.healthConditions || dog.mobilityNotes),
      }
    }),
  }
}

// ---------- O-09 profile ----------

export type WalkHistoryItem = { id: string; start: string; state: string; serviceName: string; walkerFirstName: string | null }
export type DogProfile = { dog: Dog; files: DogFileView[]; history: WalkHistoryItem[]; vaccinesOk: boolean }

export async function loadDogProfile(uid: string, dogId: string): Promise<DogProfile | null> {
  if (!/^[0-9a-f-]{36}$/i.test(dogId)) return null
  const base = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return null
    const d = (await c.query(`select ${DOG_SELECT} from public.dogs where id = $1 and household_id = $2`, [dogId, hh])).rows[0]
    if (!d) return null
    // Walk history reads shifts by dog_ids, under the owner's own row-level security.
    const history = (
      await c.query(
        `select s.id, s.scheduled_start, s.state, sv.name as service_name, p.first_name as walker_first_name
           from public.shifts s join public.services sv on sv.id = s.service_id
           left join public.profiles p on p.id = s.walker_id
          where s.household_id = $1 and $2 = any (s.dog_ids)
          order by s.scheduled_start desc limit 50`,
        [hh, dogId],
      )
    ).rows.map((r) => ({
      id: r.id,
      start: new Date(r.scheduled_start).toISOString(),
      state: r.state,
      serviceName: r.service_name,
      walkerFirstName: r.walker_first_name,
    }))
    return { dog: mapDog(d), history }
  })
  if (!base) return null
  const files = await listFilesFor(uid, [dogId])
  return { ...base, files, vaccinesOk: vaccinesOk(base.dog, files.some((f) => f.kind === 'vaccine_record')) }
}

// ---------- writes ----------

/** P-10 Add a dog: the short form. The intake steps for this dog stay open until the full profile is done. */
export async function addQuickDog(uid: string, input: unknown): Promise<DogResult<{ id: string }>> {
  const p = quickDog.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    if ((await countActive(c, hh)) >= MAX_ACTIVE_DOGS) return fail('DOG_LIMIT', `You can have up to ${MAX_ACTIVE_DOGS} dogs on your account.`)
    const id = (
      await c.query(`insert into public.dogs (household_id, name, weight_lb, birth_date) values ($1, $2, $3, $4) returning id`, [
        hh,
        p.data.name,
        p.data.weightLb,
        p.data.birthDate,
      ])
    ).rows[0].id as string
    await recomputeProgress(c, hh)
    return { ok: true, data: { id } }
  })
}

export const DOG_SECTIONS = { basics: 2, health: 4, behavior: 5, care: 6 } as const
export type DogSection = keyof typeof DOG_SECTIONS

/** O-09 edit and save, one tab at a time. A valid save also counts as that dog's intake step. */
export async function updateDogSection(uid: string, dogId: string, section: DogSection, input: unknown): Promise<DogResult> {
  const raw = { ...(input as Record<string, unknown>), id: dogId }
  const schema = section === 'basics' ? dogBasics : section === 'health' ? dogHealth : section === 'behavior' ? dogBehavior : dogCare
  const p = schema.safeParse(raw)
  if (!p.success) return invalid(fieldErrors(p.error))
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    const exists = (await c.query(`select 1 from public.dogs where id = $1 and household_id = $2 and not archived`, [dogId, hh])).rowCount
    if (!exists) return fail('NOT_FOUND', 'We could not find that dog.')
    const data = p.data as never
    if (section === 'basics') await writeBasics(c, hh, data)
    else if (section === 'health') await writeHealth(c, hh, data)
    else if (section === 'behavior') await writeBehavior(c, hh, data)
    else await writeCare(c, hh, data)
    if (section !== 'care') await markDogStep(c, hh, dogId, DOG_SECTIONS[section])
    await recomputeProgress(c, hh)
    return { ok: true, data: undefined }
  })
}

export async function setDogArchived(uid: string, dogId: string, archived: boolean): Promise<DogResult> {
  if (!/^[0-9a-f-]{36}$/i.test(dogId)) return fail('NOT_FOUND', 'We could not find that dog.')
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    if (!archived && (await countActive(c, hh)) >= MAX_ACTIVE_DOGS) {
      return fail('DOG_LIMIT', `You can have up to ${MAX_ACTIVE_DOGS} dogs on your account. Archive one first.`)
    }
    const r = await c.query(`update public.dogs set archived = $3 where id = $1 and household_id = $2`, [dogId, hh, archived])
    if (!r.rowCount) return fail('NOT_FOUND', 'We could not find that dog.')
    await recomputeProgress(c, hh)
    return { ok: true, data: undefined }
  })
}

