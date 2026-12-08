/**
 * Form state for the dog sections. Shared by the intake wizard (A-05) and the dog profile (O-09).
 * Inputs hold strings while editing; toInput* turns them into what the zod schemas expect, leaving a
 * missing answer undefined so the server names the field.
 */

/** The dog fields the browser needs. Matches server/dogs.ts Dog, kept here so client code does not import the server. */
export type DogView = {
  id: string
  name: string
  breed: string | null
  sex: 'male' | 'female' | null
  neutered: boolean | null
  birthDate: string | null
  weightLb: number | null
  sizeClass: 'small' | 'medium' | 'large' | 'giant' | null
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

export type FileView = { id: string; dogId: string; kind: 'photo' | 'vaccine_record'; url: string; isPdf: boolean; createdAt: string }

export type Errors = Record<string, string>
export type YesNo = '' | 'yes' | 'no'

const yn = (b: boolean | null | undefined): YesNo => (b == null ? '' : b ? 'yes' : 'no')
const fromYn = (v: YesNo): boolean | undefined => (v === '' ? undefined : v === 'yes')
const s = (v: string | null | undefined) => v ?? ''

export type BasicsForm = {
  id?: string
  key: string
  name: string
  breed: string
  sex: '' | 'male' | 'female'
  neutered: YesNo
  birthDate: string
  weightLb: string
  colorMarkings: string
  microchip: string
}
export const basicsFrom = (d?: DogView, key = d?.id ?? 'new'): BasicsForm => ({
  id: d?.id,
  key,
  name: s(d?.name),
  breed: s(d?.breed),
  sex: d?.sex ?? '',
  neutered: yn(d?.neutered),
  birthDate: s(d?.birthDate),
  weightLb: d?.weightLb == null ? '' : String(d.weightLb),
  colorMarkings: s(d?.colorMarkings),
  microchip: s(d?.microchip),
})
export const basicsInput = (f: BasicsForm) => ({
  id: f.id,
  name: f.name,
  breed: f.breed,
  sex: f.sex || undefined,
  neutered: fromYn(f.neutered),
  birthDate: f.birthDate,
  weightLb: f.weightLb,
  colorMarkings: f.colorMarkings,
  microchip: f.microchip,
})

export type HealthForm = {
  id: string
  vetName: string
  vetPhone: string
  vaccinesCurrent: YesNo
  vaccineExpiry: string
  medications: string
  allergies: string
  feedingInstructions: string
  healthConditions: string
  mobilityNotes: string
}
export const healthFrom = (d: DogView): HealthForm => ({
  id: d.id,
  vetName: s(d.vetName),
  vetPhone: s(d.vetPhone),
  // A dog never saved in step 4 has the column default (false); show it unanswered until a vet is set.
  vaccinesCurrent: d.vetName ? yn(d.vaccinesCurrent) : '',
  vaccineExpiry: s(d.vaccineExpiry),
  medications: s(d.medications),
  allergies: s(d.allergies),
  feedingInstructions: s(d.feedingInstructions),
  healthConditions: s(d.healthConditions),
  mobilityNotes: s(d.mobilityNotes),
})
export const healthInput = (f: HealthForm) => ({ ...f, vaccinesCurrent: fromYn(f.vaccinesCurrent), vaccineExpiry: f.vaccineExpiry || null })

export type BehaviorForm = {
  id: string
  biteHistory: YesNo
  biteDetails: string
  reactiveTo: string[]
  leashBehavior: '' | 'loose' | 'pulls' | 'reactive'
  recall: '' | 'good' | 'fair' | 'poor'
  fearsTriggers: string
  goodWithDogs: '' | 'yes' | 'no' | 'unsure'
  goodWithPeople: '' | 'yes' | 'no' | 'unsure'
  goodWithKids: '' | 'yes' | 'no' | 'unsure'
  escapeRisk: boolean
  eatsThingsOutside: boolean
  walkPace: string
  treatsAllowed: boolean
}
export const behaviorFrom = (d: DogView): BehaviorForm => ({
  id: d.id,
  biteHistory: d.leashBehavior ? yn(d.biteHistory) : '',
  biteDetails: s(d.biteDetails),
  reactiveTo: d.reactiveTo ?? [],
  leashBehavior: d.leashBehavior ?? '',
  recall: d.recall ?? '',
  fearsTriggers: s(d.fearsTriggers),
  goodWithDogs: d.goodWithDogs ?? '',
  goodWithPeople: d.goodWithPeople ?? '',
  goodWithKids: d.goodWithKids ?? '',
  escapeRisk: d.escapeRisk,
  eatsThingsOutside: d.eatsThingsOutside,
  walkPace: s(d.walkPace),
  treatsAllowed: d.treatsAllowed,
})
export const behaviorInput = (f: BehaviorForm) => ({
  ...f,
  biteHistory: fromYn(f.biteHistory),
  leashBehavior: f.leashBehavior || undefined,
  recall: f.recall || undefined,
  goodWithDogs: f.goodWithDogs || undefined,
  goodWithPeople: f.goodWithPeople || undefined,
  goodWithKids: f.goodWithKids || undefined,
})

export type CareForm = { id: string; pottyNotes: string; specialInstructions: string }
export const careFrom = (d: DogView): CareForm => ({ id: d.id, pottyNotes: s(d.pottyNotes), specialInstructions: s(d.specialInstructions) })

/** Errors for one dog, from a step's "dogs.1.name" keys or a profile's "name" keys. */
export function scoped(errors: Errors | undefined, prefix: string): Errors {
  const out: Errors = {}
  for (const [k, v] of Object.entries(errors ?? {})) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v
  return out
}

export const SEX_WORDS = { male: 'Male', female: 'Female' } as const
export const LEASH_WORDS = { loose: 'Walks on a loose leash', pulls: 'Pulls', reactive: 'Reacts on the leash' } as const
export const RECALL_WORDS = { good: 'Comes back every time', fair: 'Usually comes back', poor: 'Rarely comes back' } as const
export const YNU_WORDS = { yes: 'Yes', no: 'No', unsure: 'Not sure' } as const
export const REACTIVE_WORDS: Record<string, string> = {
  dogs: 'Other dogs',
  people: 'People',
  bikes: 'Bikes',
  cars: 'Cars',
  squirrels: 'Squirrels',
  other: 'Something else',
}

/** Age in plain words from a birth date. */
export function ageWords(birthDate: string | null, now = new Date()): string | null {
  if (!birthDate) return null
  const b = new Date(`${birthDate}T12:00:00Z`)
  if (Number.isNaN(b.getTime())) return null
  let months = (now.getUTCFullYear() - b.getUTCFullYear()) * 12 + (now.getUTCMonth() - b.getUTCMonth())
  if (now.getUTCDate() < b.getUTCDate()) months -= 1
  if (months < 1) return 'Under a month old'
  if (months < 24) return `${months} month${months === 1 ? '' : 's'} old`
  return `${Math.floor(months / 12)} years old`
}
