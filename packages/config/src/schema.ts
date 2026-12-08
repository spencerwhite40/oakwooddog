import { z } from 'zod'

const cents = z.number().int().min(0)
const pct = z.number().min(0).max(100)

const serviceSchema = z.object({
  oneOff: cents,
  recurring: cents,
  extraDogOneOff: cents,
  extraDogRecurring: cents,
  maxDogs: z.number().int().min(1).max(4),
  minutes: z.number().int().positive(),
})

export const sizeClasses = ['small', 'medium', 'large', 'giant'] as const
export type SizeClass = (typeof sizeClasses)[number]

export const serviceCodes = ['walk30', 'walk60', 'checkin15', 'dropin30', 'overnight'] as const
/** Walks are booked one visit at a time; pet sitting (drop-ins and overnights) is booked as a stay over a date range. */
export const walkServiceCodes = ['walk30', 'walk60', 'checkin15'] as const
export const sittingServiceCodes = ['dropin30', 'overnight'] as const
export type SittingServiceCode = (typeof sittingServiceCodes)[number]
export type ServiceCode = (typeof serviceCodes)[number]

export const configSchema = z
  .object({
    prices: z.object({ walk30: serviceSchema, walk60: serviceSchema, checkin15: serviceSchema, dropin30: serviceSchema, overnight: serviceSchema }),
    surcharges: z.object({
      sameDayCents: cents,
      sameDayHours: z.number().positive(),
      holidayCents: cents,
      outOfAreaCents: cents,
      serviceAreaMiles: z.number().positive(),
    }),
    cancellation: z.object({
      freeHours: z.number().positive(),
      lateFeePct: pct,
      veryLateHours: z.number().positive(),
      veryLateFeePct: pct,
      ownerNoShowFeePct: pct,
      walkerCancelBonusCents: cents,
      walkerCancelBonusMaxPctOfFee: pct,
    }),
    credits: z.object({
      expires: z.boolean(),
      remainderDefault: z.enum(['credit', 'card']),
      refundUnusedOnClose: z.boolean(),
      adminGrantConfirmAboveCents: cents,
    }),
    unclaimed: z.object({
      alertHours: z.number().positive(),
      ownerNoticeHours: z.number().positive(),
      autoCancelMinutes: z.number().int().positive(),
    }),
    incidents: z.object({ ackMinutes: z.number().int().positive() }),
    support: z.object({ replyBusinessDays: z.number().int().positive() }),
    training: z.object({ passPct: pct, version: z.number().int().positive() }),
    /** One-person launch: the business owner (an admin with a walker profile) is the only walker and every new walk goes to them. */
    solo: z.object({ enabled: z.boolean() }),
    deletion: z.object({
      eraseAfterDays: z.number().int().positive(),
      financialRetentionYears: z.number().int().positive(),
    }),
    recurring: z.object({
      minVisitsPerWeek: z.number().int().positive(),
      minWeeks: z.number().int().positive(),
      billing: z.literal('weekly_in_advance'),
    }),
    pay: z.object({
      bufferMinutes: z.number().int().min(0),
      bandMinCentsPerHr: cents,
      bandMaxCentsPerHr: cents,
      ramp: z
        .array(z.object({ hoursOut: z.number().min(0), cents }))
        .min(1)
        .refine(
          (r) => r.every((e, i) => i === 0 || (e.hoursOut < r[i - 1]!.hoursOut && e.cents >= r[i - 1]!.cents)),
          'ramp must be ordered by hoursOut descending with non-decreasing cents',
        ),
      modifierMaxCentsPerHr: cents,
      modifierWeights: z
        .object({ dogRating: z.number().min(0), dogCount: z.number().min(0), dogSize: z.number().min(0), distance: z.number().min(0) })
        .refine((w) => Math.abs(w.dogRating + w.dogCount + w.dogSize + w.distance - 1) < 1e-9, 'weights must sum to 1'),
      targetTakeCentsPerHr: cents,
      hardTakeFloorCentsPerHr: cents,
      sizeScore: z.object({
        small: z.number().min(0).max(1),
        medium: z.number().min(0).max(1),
        large: z.number().min(0).max(1),
        giant: z.number().min(0).max(1),
      }),
      unratedDogScore: z.number().min(0).max(1),
      recomputeMinutes: z.number().int().positive(),
      conflictBufferMinutes: z.number().int().min(0),
    }),
    penalties: z.object({
      lateCancelHours: z.number().positive(),
      lateCancelCents: cents,
      noShowCents: cents,
      waiverHoursBeforeStart: z.number().min(0),
      noShowGraceMinutes: z.number().int().min(0),
      strikeWindowDays: z.number().int().positive(),
      strikesToDeactivate: z.number().int().positive(),
    }),
    geo: z.object({
      arrivalRadiusM: z.number().positive(),
      walkStartDistanceM: z.number().positive(),
      sampleSeconds: z.number().positive(),
      sampleMeters: z.number().positive(),
      goodAccuracyM: z.number().positive(),
      serverArrivalToleranceM: z.number().positive(),
      consecutiveGoodReadings: z.number().int().positive(),
    }),
    routes: z.object({
      count: z.number().int().positive(),
      minMeters: z.number().positive(),
      maxMeters: z.number().positive(),
      profile: z.literal('walking'),
    }),
    access: z.object({ revealWindowHoursAfterWalk: z.number().positive() }),
    chat: z.object({ closeHoursAfterWalk: z.number().positive() }),
    retention: z.object({ routeMonths: z.number().int().positive(), chatMonths: z.number().int().positive() }),
    payouts: z.object({ weekday: z.number().int().min(0).max(6) }),
    service: z.object({
      centerLat: z.number().nullable(),
      centerLng: z.number().nullable(),
      oakwoodRadiusMiles: z.number().positive(),
      /** Accept only homes on the City of Oakwood address list (sign-up, meet and greet, the area checker). */
      oakwoodOnly: z.boolean().default(true),
    }),
    timezone: z.literal('America/New_York'),
  })
  .refine((c) => c.pay.bandMinCentsPerHr <= c.pay.bandMaxCentsPerHr, 'band min must be <= band max')

export type Config = z.infer<typeof configSchema>
