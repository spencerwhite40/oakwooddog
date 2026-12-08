/**
 * The walker app's JSON API (apps/web/src/app/api/walker/**). Request schemas are shared so the phone and
 * the server check the same rules; response shapes are the JSON the screens read (times as ISO strings).
 */
import { z } from 'zod'
import { serviceCodes, sizeClasses, type SizeClass } from '@opc/config'

export const IDEMPOTENCY_HEADER = 'idempotency-key'
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/)

/** WP-4.8 behavior tags for the dog rating. */
export const DOG_RATING_TAGS = ['pulls', 'reactive', 'calm', 'shy', 'strong', 'great with others', 'treat motivated', 'hard to handle'] as const
export type DogRatingTag = (typeof DOG_RATING_TAGS)[number]

/** W-07 quick phrases for the owner note. */
export const NOTE_PHRASES = ['Great walk today.', 'Water bowl topped up.', 'Paws wiped at the door.', 'Did both kinds of business.', 'Leash is back on the hook.'] as const

const uuid = z.string().uuid()
const note = (max: number) => z.string().trim().min(1, 'Add a note').max(max)
const photoPath = z.string().trim().min(1, 'Take a photo').max(300)

export const signInBody = z.object({ email: z.string().trim().toLowerCase().email().max(254), password: z.string().min(1).max(200) })
export const refreshBody = z.object({ refreshToken: z.string().min(10).max(4000) })

export const boardQuery = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  service: z.enum(serviceCodes).optional().catch(undefined),
  miles: z.coerce.number().min(0.5).max(25).optional().catch(undefined),
  size: z.enum(sizeClasses).optional().catch(undefined),
  favorites: z.enum(['1', '0']).optional().catch(undefined),
  sort: z.enum(['soonest', 'pay', 'distance']).catch('soonest').default('soonest'),
})

export const favoriteBody = z.object({ on: z.boolean() })
export const releaseBody = z.object({ reason: z.enum(['schedule', 'sick', 'transport', 'other']) })
export const routeBody = z.union([z.object({ routeOptionId: uuid }), z.object({ own: z.literal(true) })])
export const arriveBody = z.object({
  manual: z.boolean(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
})
export const startBody = z.object({ manual: z.boolean() })
export const pointsBody = z.object({
  points: z
    .array(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracy_m: z.number().min(0).max(10_000),
        speed_mps: z.number().min(0).max(100).nullable().optional(),
        recorded_at: z.string().datetime(),
      }),
    )
    .min(1)
    .max(500),
})
export const halfwayBody = z.object({ photoPath, note: note(1000) })
export const dogRating = z.object({
  dogId: uuid,
  stars: z.number().int().min(1, 'Pick 1 to 5 stars').max(5),
  tags: z.array(z.enum(DOG_RATING_TAGS)).max(DOG_RATING_TAGS.length).default([]),
  note: note(500),
})
export const dropoffBody = z.object({ photoPath, note: note(1000), ratings: z.array(dogRating).min(1).max(2) })
export const pushTokenBody = z.object({ token: z.string().min(10).max(300), platform: z.enum(['ios', 'android']) })
export const accessBody = z.object({ fields: z.array(z.string().max(40)).max(10).optional() })

export type HalfwayInput = { photoPath: string | null; note: string }
export type WrapUpInput = { photoPath: string | null; note: string; ratings: { dogId: string; stars: number; tags: string[]; note: string }[] }

/** W-06 halfway: both a photo and a note. Field name to message; empty when it can be sent. */
export function halfwayErrors(i: HalfwayInput): Record<string, string> {
  const e: Record<string, string> = {}
  if (!i.photoPath) e.photo = 'Take a photo of the walk'
  if (!i.note.trim()) e.note = 'Add a short note for the owner'
  return e
}

/** W-07 wrap-up: photo, owner note, and stars and a walker note for every dog on the walk. */
export function wrapUpErrors(i: WrapUpInput, dogIds: readonly string[]): Record<string, string> {
  const e = halfwayErrors(i)
  for (const id of dogIds) {
    const r = i.ratings.find((x) => x.dogId === id)
    if (!r || !(r.stars >= 1 && r.stars <= 5)) e[`stars.${id}`] = 'Pick 1 to 5 stars'
    if (!r || !r.note.trim()) e[`note.${id}`] = 'Add a note for the next walker'
  }
  return e
}

// ---------- response shapes ----------

export type ApiOk<T> = { ok: true; data: T }
export type ApiErr = { ok: false; code: string; message: string; data?: unknown }
export type ApiResult<T> = ApiOk<T> | ApiErr

export type ChecklistItemView = { key: string; title: string; body: string; done: boolean; required: boolean; webPath?: string; action?: string }

export type MeView = {
  userId: string
  firstName: string | null
  status: 'active' | 'pending' | 'deactivated'
  approved: boolean
  demo: boolean
  boardLocked: boolean
  /** Solo mode: the owner is the only walker and new walks are assigned to them, so there is no board. */
  solo: boolean
  lockedReason: string | null
  checklist: { items: ChecklistItemView[]; done: number; total: number; complete: boolean }
}

export type ShiftCardView = {
  id: string
  serviceCode: string
  serviceName: string
  start: string
  durationMin: number
  walkerMinutes: number
  dogCount: number
  dogSizes: SizeClass[]
  dogNames?: string[]
  area: string
  distanceMiles: number | null
  payCents: number
  rateCentsPerHr: number
  rising: boolean
  favorite: boolean
  ratingAvg: number | null
  ratingCount: number
  recentNotes: string[]
  biteHistory: boolean
  reactiveTo: string[]
  version: number
}

/** P-23: a walk an admin offered this walker directly, shown like a board card until accepted. */
export type OfferView = { offerId: string; expiresAt: string | null; reason: string | null; shift: ShiftCardView }

export type MyShiftView = {
  id: string
  state: string
  serviceName: string
  start: string
  durationMin: number
  dogNames: string[]
  payCents: number | null
  rateCentsPerHr: number | null
  claimSource: string | null
  cancelledBy: string | null
  bonusCents: number
}

/** G-12, the same shape as payBreakdown() in walkerPay.ts. */
export type PayBreakdownView = {
  baseRateCentsPerHr: number
  adjustCentsPerHr: number
  rateCentsPerHr: number
  walkerMinutes: number
  ratePayCents: number
  payCents: number
  overrideCents: number
}

export type DogView = {
  id: string
  name: string
  breed: string | null
  sizeClass: SizeClass | null
  biteHistory: boolean
  reactiveTo: string[]
  leashBehavior: string | null
  specialInstructions: string | null
  medications: string | null
}

export type RouteOptionView = { id: string; optionIndex: number; distanceM: number; durationS: number; polyline: string }

export type WalkView = {
  arrivedAt: string | null
  walkStartedAt: string | null
  halfwayDueAt: string | null
  halfwayDoneAt: string | null
  returnedAt: string | null
  completedAt: string | null
  routeOptionId: string | null
  ownRoute: boolean
}

export type MyShiftDetailView = {
  kind: 'mine'
  id: string
  state: string
  serviceName: string
  start: string
  durationMin: number
  walkerMinutes: number
  claimSource: string | null
  lockedPayCents: number
  lockedRateCentsPerHr: number
  breakdown: PayBreakdownView
  address: { line: string; lat: number | null; lng: number | null }
  ownerFirstName: string | null
  accessMethod: string | null
  accessNotes: Record<string, string | null> | null
  dogs: DogView[]
  release: { hoursUntilStart: number; penalized: boolean; deductionCents: number; strike: boolean; waiverHours: number; weatherHold: boolean } | null
  walk: WalkView
  demoShift: boolean
}

export type OpenShiftDetailView = { kind: 'open'; shift: ShiftCardView; breakdown: PayBreakdownView }
export type PastShiftDetailView = { kind: 'past'; id: string }
export type ShiftDetailView = MyShiftDetailView | OpenShiftDetailView | PastShiftDetailView

export type TodayView = {
  greetingName: string | null
  now: string
  next: MyShiftView | null
  today: MyShiftView[]
  nearMe: ShiftCardView[]
  weekEarnedCents: number
  weekWalks: number
  standing: { activeStrikes: number; limit: number; deactivated: boolean }
  holds: { id: string; startsAt: string; endsAt: string; reason: string }[]
  /** Open shifts starting within six hours (G-16 alert strip). */
  urgentOpen: number
  boardLocked: boolean
  /** Solo mode: no board and no open walks near you. */
  solo: boolean
}

export type EarningsView = {
  weekStart: string
  weekEnd: string
  prevWeek: string
  nextWeek: string | null
  lines: { id: string; shiftId: string | null; kind: string; earnedOn: string; payCents: number; serviceName: string | null; start: string | null; status: string }[]
  deductions: { id: string; shiftId: string | null; amountCents: number; reason: string; createdAt: string; start: string | null }[]
  grossCents: number
  deductionCents: number
  netCents: number
  pendingCents: number
  paidCents: number
  yearToDateCents: number
  walks: number
  hours: number
  averagePerHourCents: number | null
}

export type ClaimView = { lockedPayCents: number; lockedRateCentsPerHr: number }
export type ClaimLostView = { nextBest: ShiftCardView[] }
export type DropoffView = { payCents: number; distanceM: number; durationS: number }
export type AccessView = { method: string | null; values: Record<string, string | null>; notes: Record<string, string | null> | null }
