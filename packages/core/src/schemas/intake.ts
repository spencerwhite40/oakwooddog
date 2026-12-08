/**
 * Owner intake (WP-2.3 to WP-2.5): one zod schema per wizard step, plus the limits the wizard, the
 * dog pages and the upload route share. The server validates every step with these; the browser
 * uses the same limits to explain them.
 */
import { z } from 'zod'
import { serviceCodes, type SizeClass } from '@opc/config'

// ---------- limits ----------

/**
 * The steps the wizard shows, by step id. Ids 3 (photos and records) and 7 (home access) are retired:
 * photos are optional on the dog page, and home access is asked on the first booking instead.
 */
export const INTAKE_FLOW = [1, 2, 4, 5, 6, 8] as const
export const INTAKE_STEP_COUNT = INTAKE_FLOW.length
/** 1-based position of a step id in the flow, for "Step 2 of 6". */
export const intakePosition = (n: number) => Math.max(1, (INTAKE_FLOW as readonly number[]).indexOf(n) + 1)
/** Dogs a household can keep active. Each visit still takes at most MAX_DOGS_PER_VISIT of them. */
export const MAX_ACTIVE_DOGS = 4
export const MAX_DOGS_PER_VISIT = 2
export const MIN_PHOTOS_PER_DOG = 3
export const MAX_PHOTOS_PER_DOG = 12
export const MAX_RECORDS_PER_DOG = 6
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const RESIZE_LONG_SIDE_PX = 1600

export const FILE_KINDS = ['photo', 'vaccine_record'] as const
export type DogFileKind = (typeof FILE_KINDS)[number]
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/heif'] as const
export const ALLOWED_TYPES: Record<DogFileKind, readonly string[]> = {
  photo: IMAGE_TYPES,
  vaccine_record: [...IMAGE_TYPES, 'application/pdf'],
}
export const EXTENSION_FOR: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'application/pdf': 'pdf',
}

/** Same thresholds as the SQL size_class_for function (0002). */
export function sizeClassForWeight(weightLb: number | null | undefined): SizeClass | null {
  if (weightLb == null || !Number.isFinite(weightLb) || weightLb <= 0) return null
  if (weightLb < 20) return 'small'
  if (weightLb < 50) return 'medium'
  if (weightLb < 90) return 'large'
  return 'giant'
}

export const SIZE_WORDS: Record<SizeClass, string> = {
  small: 'Small (under 20 lb)',
  medium: 'Medium (20 to 49 lb)',
  large: 'Large (50 to 89 lb)',
  giant: 'Giant (90 lb and up)',
}

// ---------- steps ----------

export const INTAKE_STEPS = [
  { n: 1, key: 'household', label: 'You and your home' },
  { n: 2, key: 'pets', label: 'Your dogs' },
  { n: 3, key: 'photos', label: 'Photos and records' },
  { n: 4, key: 'health', label: 'Health and care' },
  { n: 5, key: 'behavior', label: 'Behavior' },
  { n: 6, key: 'walks', label: 'Routines and preferences' },
  { n: 7, key: 'access', label: 'Home access' },
  { n: 8, key: 'agreements', label: 'Agreements' },
] as const
export type IntakeStepKey = (typeof INTAKE_STEPS)[number]['key']
/** Steps every active dog must have before the step counts as done. */
export const PER_DOG_STEPS = [2, 4, 5] as const

// ---------- field helpers ----------

const req = (max: number, msg: string) => z.string().trim().min(1, msg).max(max, `Keep this under ${max} characters`)
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters`)
    .optional()
    .nullable()
    .transform((s) => (s ? s : null))
const phoneField = (msg = 'Enter a 10-digit phone number') =>
  z
    .string()
    .trim()
    .transform((s) => s.replace(/[^\d+]/g, ''))
    .refine((s) => /^\+?1?\d{10}$/.test(s), msg)
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a full date')
const pastDate = (msg: string) =>
  dateField.refine((s) => !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && Date.parse(`${s}T12:00:00Z`) <= Date.now(), msg)
const choice = <T extends readonly [string, ...string[]]>(values: T, msg: string) => z.enum(values, { message: msg })
const dogId = z.string().uuid()

// ---------- step 1: owner and household ----------

export const intakeHousehold = z.object({
  firstName: req(60, 'Enter your first name'),
  lastName: req(60, 'Enter your last name'),
  phone: phoneField(),
  address1: req(160, 'Enter your street address'),
  address2: opt(160),
  city: req(80, 'Enter your city'),
  state: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Use the two-letter state'),
  zip: z
    .string()
    .trim()
    .regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code'),
  emergencyContactName: req(120, 'Enter an emergency contact'),
  emergencyContactPhone: phoneField('Enter a 10-digit phone number for your emergency contact'),
})
export type IntakeHousehold = z.infer<typeof intakeHousehold>

// ---------- step 2: pet profiles (repeatable) ----------

export const dogBasics = z.object({
  id: dogId.optional(),
  name: req(60, "Enter your dog's name"),
  breed: req(80, 'Enter the breed, or "mixed"'),
  sex: choice(['male', 'female'], 'Choose male or female'),
  neutered: z.boolean({ message: 'Tell us if your dog is spayed or neutered' }),
  birthDate: pastDate('Enter a birth date in the past. A good guess is fine.'),
  weightLb: z.coerce
    .number({ message: 'Enter the weight in pounds' })
    .int('Use whole pounds')
    .min(1, 'Enter the weight in pounds')
    .max(250, 'Enter a weight up to 250 pounds'),
  colorMarkings: opt(200),
  microchip: opt(40),
})
export type DogBasics = z.infer<typeof dogBasics>

export const intakePets = z.object({
  dogs: z
    .array(dogBasics)
    .min(1, 'Add at least one dog')
    .max(MAX_ACTIVE_DOGS, `You can add up to ${MAX_ACTIVE_DOGS} dogs`),
})

/** P-10 Add a dog: the short form. The full profile is finished later. */
export const quickDog = z.object({
  name: req(60, "Enter your dog's name"),
  weightLb: z.coerce
    .number({ message: 'Enter the weight in pounds' })
    .int('Use whole pounds')
    .min(1, 'Enter the weight in pounds')
    .max(250, 'Enter a weight up to 250 pounds'),
  birthDate: pastDate('Enter a birth date in the past. A good guess is fine.'),
})
export type QuickDog = z.infer<typeof quickDog>

// ---------- step 3: photos and records (checked from dog_files, no input) ----------

export const uploadRequest = z.object({
  dogId,
  kind: z.enum(FILE_KINDS),
  contentType: z.string().max(100),
  size: z.number().int().min(1, 'The file is empty').max(MAX_UPLOAD_BYTES, 'Files can be up to 10 MB'),
  replaceId: z.string().uuid().optional(),
})
export const uploadConfirm = z.object({
  dogId,
  kind: z.enum(FILE_KINDS),
  path: z.string().min(10).max(300),
  replaceId: z.string().uuid().optional(),
})

// ---------- step 4: health and care ----------

export const dogHealth = z
  .object({
    id: dogId,
    vetName: req(120, 'Enter your vet or clinic'),
    vetPhone: phoneField("Enter your vet's 10-digit phone number"),
    vaccinesCurrent: z.boolean({ message: 'Tell us if vaccines are current' }),
    vaccineExpiry: dateField.optional().nullable(),
    medications: opt(1000),
    allergies: opt(1000),
    feedingInstructions: opt(1000),
    healthConditions: opt(1000),
    mobilityNotes: opt(1000),
  })
  .refine((d) => !d.vaccinesCurrent || Boolean(d.vaccineExpiry), {
    message: 'Enter when the next vaccine is due',
    path: ['vaccineExpiry'],
  })
export type DogHealth = z.infer<typeof dogHealth>

export const emergencyVet = z
  .object({
    emergencyVetAuthorized: z.boolean(),
    emergencyVetLimitCents: z.coerce.number().int().min(0).max(1_000_000, 'Set a limit up to $10,000'),
  })
  .refine((v) => !v.emergencyVetAuthorized || v.emergencyVetLimitCents > 0, {
    message: 'Set a spending limit for emergency care',
    path: ['emergencyVetLimitCents'],
  })

export const intakeHealth = z.object({
  dogs: z.array(dogHealth).min(1),
  emergency: emergencyVet,
})

/** O-14 household page: one vet for every dog, emergency care, and when to reach the owner. */
export const householdCare = z
  .object({
    vetName: opt(120),
    vetPhone: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((s) => (s ? s.replace(/[^\d+]/g, '') : null))
      .refine((s) => s == null || /^\+?1?\d{10}$/.test(s), "Enter your vet's 10-digit phone number"),
    preferredContactTimes: opt(300),
  })
  .and(emergencyVet)
  .refine((v) => !v.vetName || Boolean(v.vetPhone), { message: "Enter your vet's phone number", path: ['vetPhone'] })

// ---------- step 5: behavior ----------

export const REACTIVE_TO = ['dogs', 'people', 'bikes', 'cars', 'squirrels', 'other'] as const
const yesNoUnsure = choice(['yes', 'no', 'unsure'], 'Choose yes, no or unsure')

export const dogBehavior = z
  .object({
    id: dogId,
    biteHistory: z.boolean({ message: 'Tell us about any bite history' }),
    biteDetails: opt(1000),
    reactiveTo: z.array(z.enum(REACTIVE_TO)).max(REACTIVE_TO.length).default([]),
    leashBehavior: choice(['loose', 'pulls', 'reactive'], 'Choose how your dog walks on a leash'),
    recall: choice(['good', 'fair', 'poor'], 'Choose how well your dog comes back'),
    fearsTriggers: opt(1000),
    goodWithDogs: yesNoUnsure,
    goodWithPeople: yesNoUnsure,
    goodWithKids: yesNoUnsure,
    escapeRisk: z.boolean(),
    eatsThingsOutside: z.boolean(),
    walkPace: opt(60),
    treatsAllowed: z.boolean(),
  })
  .refine((d) => !d.biteHistory || Boolean(d.biteDetails), {
    message: 'Tell us what happened, so your walker can plan',
    path: ['biteDetails'],
  })
export type DogBehavior = z.infer<typeof dogBehavior>

export const intakeBehavior = z.object({ dogs: z.array(dogBehavior).min(1) })

// ---------- step 6: walk preferences ----------

export const dogCare = z.object({
  id: dogId,
  pottyNotes: opt(500),
  specialInstructions: opt(2000),
})

export const walkPrefs = z.object({
  preferredService: z.enum(serviceCodes).optional().nullable(),
  preferredTimes: opt(500),
  routePreferences: opt(1000),
  otherPetsNotes: opt(500),
})

export const intakeWalks = walkPrefs.extend({ dogs: z.array(dogCare).default([]) })

// ---------- step 7: home access ----------

export const ACCESS_METHODS = ['owner_home', 'key_hidden', 'lockbox', 'smart_lock', 'garage_code', 'door_code', 'other'] as const
export const ACCESS_METHOD_WORDS: Record<(typeof ACCESS_METHODS)[number], string> = {
  owner_home: 'Someone will be home',
  key_hidden: 'A hidden key',
  lockbox: 'A lockbox',
  smart_lock: 'A smart lock',
  garage_code: 'A garage code',
  door_code: 'A door keypad code',
  other: 'Something else',
}
/** Every one of these is stored encrypted (home_access *_enc) and shown masked. */
export const SECRET_ACCESS_FIELDS = [
  'keyLocation',
  'lockboxCode',
  'smartLock',
  'garageCode',
  'doorCode',
  'alarmInfo',
  'entryInstructions',
] as const
export type SecretAccessField = (typeof SECRET_ACCESS_FIELDS)[number]
export const SECRET_ACCESS_COLUMNS: Record<SecretAccessField, string> = {
  keyLocation: 'key_location_enc',
  lockboxCode: 'lockbox_code_enc',
  smartLock: 'smart_lock_enc',
  garageCode: 'garage_code_enc',
  doorCode: 'door_code_enc',
  alarmInfo: 'alarm_info_enc',
  entryInstructions: 'entry_instructions_enc',
}
export const SECRET_ACCESS_LABELS: Record<SecretAccessField, string> = {
  keyLocation: 'Where the key is',
  lockboxCode: 'Lockbox code',
  smartLock: 'Smart lock code or app instructions',
  garageCode: 'Garage code',
  doorCode: 'Door code',
  alarmInfo: 'Alarm code and how to turn it off',
  entryInstructions: 'How to get in',
}
const SECRET_MAX: Record<SecretAccessField, number> = {
  keyLocation: 500,
  lockboxCode: 40,
  smartLock: 500,
  garageCode: 40,
  doorCode: 40,
  alarmInfo: 500,
  entryInstructions: 2000,
}

export const intakeHomeAccess = z.object({
  method: z.enum(ACCESS_METHODS, { message: 'Choose how your walker gets in' }),
  /** New values only. A field left out keeps what is saved. */
  secrets: z
    .object(
      Object.fromEntries(SECRET_ACCESS_FIELDS.map((f) => [f, z.string().trim().max(SECRET_MAX[f], `Keep this under ${SECRET_MAX[f]} characters`).optional()])) as Record<
        SecretAccessField,
        z.ZodOptional<z.ZodString>
      >,
    )
    .default({}),
  /** Saved values to remove. */
  clear: z.array(z.enum(SECRET_ACCESS_FIELDS)).max(SECRET_ACCESS_FIELDS.length).default([]),
  parkingNotes: opt(500),
  petLocationInHome: opt(500),
  leashLocation: opt(200),
  wasteBagsLocation: opt(200),
  waterFoodLocation: opt(200),
})
export type IntakeHomeAccess = z.input<typeof intakeHomeAccess>

/** What each access method needs before the step counts as done. */
export const ACCESS_REQUIRED: Record<(typeof ACCESS_METHODS)[number], SecretAccessField[]> = {
  owner_home: [],
  key_hidden: ['keyLocation'],
  lockbox: ['lockboxCode'],
  smart_lock: ['smartLock'],
  garage_code: ['garageCode'],
  door_code: ['doorCode'],
  other: ['entryInstructions'],
}

/** "••••" plus the last two characters (WP-2.5). Short values show the dots only. */
export function maskSecret(plain: string): string {
  return plain.length > 4 ? `••••${plain.slice(-2)}` : '••••'
}

// ---------- step 8: agreements ----------

/** Each agreement is its own checkbox, stored with the version of the legal page it points to. */
export const AGREEMENTS = [
  { key: 'service_terms', doc: 'terms', label: 'I agree to the terms of service.' },
  { key: 'cancellation_policy', doc: 'cancellation', label: 'I agree to the cancellation policy.' },
  {
    key: 'emergency_vet',
    doc: 'terms',
    label: 'I understand how emergency vet care works and the limit I set.',
  },
  {
    key: 'photo_location',
    doc: 'privacy',
    label: 'I agree to walk photos and to walker location during the walk.',
  },
] as const
export type AgreementKey = (typeof AGREEMENTS)[number]['key']

export const intakeAgreements = z.object(
  Object.fromEntries(AGREEMENTS.map((a) => [a.key, z.literal(true, { message: 'Tick this box to continue' })])) as Record<
    AgreementKey,
    z.ZodLiteral<true>
  >,
)

/** The schema for each step's input, by step number. Step 3 has no input. */
export const STEP_SCHEMAS = {
  1: intakeHousehold,
  2: intakePets,
  4: intakeHealth,
  5: intakeBehavior,
  6: intakeWalks,
  7: intakeHomeAccess,
  8: intakeAgreements,
} as const

/** zod issues as { "dogs.0.name": "Enter your dog's name" }: first message per field. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const i of error.issues) {
    const k = i.path.map(String).join('.') || '_'
    out[k] ??= i.message
  }
  return out
}
