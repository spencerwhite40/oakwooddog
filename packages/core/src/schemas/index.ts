/** zod input schemas shared by the web app, the walker app and the server actions. */
import { z } from 'zod'
import { serviceCodes, sizeClasses } from '@opc/config'

const trimmed = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined))
export const phone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[^\d+]/g, ''))
  .refine((s) => /^\+?1?\d{10}$/.test(s), 'Enter a 10-digit phone number')
export const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254)
export const uuid = z.string().uuid()
export const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')
export const localDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

export const meetGreetRequest = z.object({
  name: trimmed(120),
  email,
  phone,
  address: trimmed(240),
  dogsText: trimmed(1000),
  preferredTimes: trimmed(500),
  website: z.string().max(0).optional(), // honeypot
})

export const walkerInterest = z.object({
  name: trimmed(120),
  email,
  phone,
  address: trimmed(240),
  isOakwoodResident: z.boolean(),
  notes: optionalText(2000),
  website: z.string().max(0).optional(),
})

export const contactForm = z.object({
  name: trimmed(120),
  email,
  topic: z.enum(['booking', 'billing', 'walker', 'account', 'other']),
  message: trimmed(5000),
  shiftId: uuid.optional(),
  website: z.string().max(0).optional(),
})

export const household = z.object({
  address1: trimmed(160),
  address2: optionalText(160),
  city: trimmed(80),
  state: z.string().trim().length(2).toUpperCase(),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a ZIP code'),
  emergencyContactName: trimmed(120),
  emergencyContactPhone: phone,
  emergencyVetAuthorized: z.boolean(),
  emergencyVetLimitCents: z.number().int().min(0).max(1_000_000),
})

export const yesNoUnsure = z.enum(['yes', 'no', 'unsure'])

export const dog = z.object({
  name: trimmed(60),
  breed: trimmed(80),
  sex: z.enum(['male', 'female']),
  neutered: z.boolean(),
  birthDate: localDateStr.optional(),
  weightLb: z.number().int().min(1).max(250),
  colorMarkings: optionalText(200),
  microchip: optionalText(40),
  vetName: trimmed(120),
  vetPhone: phone,
  vaccinesCurrent: z.boolean(),
  vaccineExpiry: localDateStr.optional(),
  medications: optionalText(1000),
  allergies: optionalText(1000),
  feedingInstructions: optionalText(1000),
  healthConditions: optionalText(1000),
  mobilityNotes: optionalText(1000),
  biteHistory: z.boolean(),
  biteDetails: optionalText(1000),
  reactiveTo: z.array(z.string().trim().max(40)).max(12).default([]),
  leashBehavior: z.enum(['loose', 'pulls', 'reactive']),
  recall: z.enum(['good', 'fair', 'poor']),
  fearsTriggers: optionalText(1000),
  goodWithDogs: yesNoUnsure,
  goodWithPeople: yesNoUnsure,
  goodWithKids: yesNoUnsure.optional().nullable(),
  escapeRisk: z.boolean(),
  eatsThingsOutside: z.boolean(),
  walkPace: optionalText(60),
  pottyNotes: optionalText(500),
  treatsAllowed: z.boolean(),
  specialInstructions: optionalText(2000),
}).refine((d) => !d.biteHistory || (d.biteDetails && d.biteDetails.length > 0), { message: 'Tell us about the bite history', path: ['biteDetails'] })

export const accessMethods = ['owner_home', 'key_hidden', 'lockbox', 'smart_lock', 'garage_code', 'door_code', 'other'] as const
export const homeAccess = z.object({
  method: z.enum(accessMethods),
  keyLocation: optionalText(500),
  lockboxCode: optionalText(40),
  smartLock: optionalText(500),
  garageCode: optionalText(40),
  doorCode: optionalText(40),
  alarmInfo: optionalText(500),
  entryInstructions: optionalText(2000),
  parkingNotes: optionalText(500),
  petLocationInHome: optionalText(500),
  leashLocation: optionalText(200),
  wasteBagsLocation: optionalText(200),
  waterFoodLocation: optionalText(200),
  otherPetsNotes: optionalText(500),
})
export const encryptedAccessFields = ['keyLocation', 'lockboxCode', 'smartLock', 'garageCode', 'doorCode', 'alarmInfo', 'entryInstructions'] as const

export const sizeClass = z.enum(sizeClasses)
export const serviceCode = z.enum(serviceCodes)

export const bookOneOff = z.object({
  service: serviceCode,
  dogIds: z.array(uuid).min(1).max(2),
  start: z.string().datetime(),
  promotionCode: optionalText(40),
  routeOptionId: uuid.optional(),
  ownRoute: z.boolean().default(false),
})

export const planVisit = z.object({ service: serviceCode, weekday: z.number().int().min(0).max(6), startLocalTime: localTime, dogIds: z.array(uuid).min(1).max(2) })
export const startPlan = z.object({ visits: z.array(planVisit).min(2).max(14), startDate: localDateStr })

export const availabilityWindow = z
  .object({ weekday: z.number().int().min(0).max(6), start: localTime, end: localTime })
  .refine((w) => w.end > w.start, { message: 'End must be after start', path: ['end'] })
export const availability = z.array(availabilityWindow).max(42)

export const autoBookRule = z.object({
  enabled: z.boolean(),
  serviceCodes: z.array(serviceCode).min(1),
  minRateCentsPerHr: z.number().int().min(0).max(10_000),
  maxDistanceMiles: z.number().min(0).max(25),
  maxDogs: z.number().int().min(1).max(2),
  maxSizeClass: sizeClass,
  onlyWithinAvailability: z.boolean(),
  earliestHoursAhead: z.number().min(0).max(168),
  maxShiftsPerDay: z.number().int().min(1).max(12),
})

export const dogRating = z.object({ stars: z.number().int().min(1).max(5), tags: z.array(z.string().max(40)).max(10).default([]), note: trimmed(1000) })
export const walkerRating = z.object({ stars: z.number().int().min(1).max(5), tags: z.array(z.string().max(40)).max(10).default([]), privateNote: optionalText(1000) })

export const chatMessage = z.object({ threadId: uuid, body: trimmed(2000) })

export const incidentReport = z.object({
  shiftId: uuid,
  type: z.enum(['person_danger', 'dog_injured', 'dog_loose', 'bite', 'walker_hurt', 'no_access', 'wrong_dog', 'property', 'unsafe', 'neglect', 'access_leak', 'other']),
  severity: z.enum(['info', 'urgent', 'emergency']),
  note: trimmed(4000),
  photoPaths: z.array(z.string().max(300)).max(6).default([]),
})

export const reasonRequired = z.object({ reason: trimmed(1000) })

export const locationPoint = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(10_000),
  speedMps: z.number().min(0).max(100).nullable().optional(),
  recordedAt: z.string().datetime(),
})
export const locationBatch = z.object({ shiftId: uuid, points: z.array(locationPoint).min(1).max(500) })

export type MeetGreetRequest = z.infer<typeof meetGreetRequest>
export type DogInput = z.infer<typeof dog>
export type HomeAccessInput = z.infer<typeof homeAccess>
export type AutoBookRuleInput = z.infer<typeof autoBookRule>

export * from './intake'
