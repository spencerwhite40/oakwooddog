import 'server-only'
import type { SizeClass } from '@opc/config'
import { ErrorCode, err, ok, type Result } from '@opc/core'
import type { Tx } from './db'

/**
 * Booking readiness (WP-2.3, WP-2.4, WP-2.7). A household can book once intake is complete, and each dog on
 * a visit needs at least 3 photos, a vaccine record and a weight (for its size class). A visit takes at
 * most 2 dogs, so a household with more than 2 dogs books them on separate visits.
 */
export const MIN_DOG_PHOTOS = 3
export const MAX_DOGS_PER_VISIT = 2

export type DogReadiness = {
  id: string
  name: string
  sizeClass: SizeClass | null
  photoCount: number
  hasVaccineRecord: boolean
  ready: boolean
  /** What is missing, in owner words. */
  missing: string[]
}

export type Readiness = {
  householdId: string
  intakeComplete: boolean
  inServiceArea: boolean
  hasLocation: boolean
  distanceMiles: number
  dogs: DogReadiness[]
  /** True when intake is done and at least one dog can go on a visit. */
  canBook: boolean
  /** Why booking is closed, in owner words. Empty when canBook. */
  blockers: string[]
}

type DogRow = { id: string; name: string; size_class: SizeClass | null; photos: number; vaccines: number }

export function evaluateDog(d: DogRow): DogReadiness {
  const missing: string[] = []
  if (d.photos < MIN_DOG_PHOTOS) {
    const need = MIN_DOG_PHOTOS - d.photos
    missing.push(`${need} more photo${need === 1 ? '' : 's'}`)
  }
  if (d.vaccines < 1) missing.push('a vaccine record')
  if (!d.size_class) missing.push('a weight')
  return { id: d.id, name: d.name, sizeClass: d.size_class, photoCount: d.photos, hasVaccineRecord: d.vaccines > 0, ready: missing.length === 0, missing }
}

export function evaluateReadiness(input: {
  householdId: string
  intakeCompletedAt: Date | string | null
  inServiceArea: boolean
  hasLocation: boolean
  distanceMiles: number | null
  dogs: DogRow[]
}): Readiness {
  const dogs = input.dogs.map(evaluateDog)
  const intakeComplete = input.intakeCompletedAt != null
  const blockers: string[] = []
  if (!intakeComplete) blockers.push('Finish every step of your profile first.')
  if (dogs.length === 0) blockers.push('Add your dog to your profile.')
  else if (!dogs.some((d) => d.ready)) blockers.push('Each dog needs 3 photos and a vaccine record before the first walk.')
  return {
    householdId: input.householdId,
    intakeComplete,
    inServiceArea: input.inServiceArea,
    hasLocation: input.hasLocation,
    distanceMiles: input.distanceMiles ?? 0,
    dogs,
    canBook: blockers.length === 0,
    blockers,
  }
}

/** Reads readiness for one household. Works as the owner (row-level security) or under the service role. */
export async function loadReadiness(c: Tx, householdId: string): Promise<Readiness | null> {
  const h = (
    await c.query(
      `select h.id, h.in_service_area, h.lat, h.lng, h.distance_miles_from_oakwood, ip.completed_at
         from public.households h left join public.intake_progress ip on ip.household_id = h.id
        where h.id = $1`,
      [householdId],
    )
  ).rows[0]
  if (!h) return null
  const dogs = (
    await c.query(
      `select d.id, d.name, d.size_class,
              (select count(*)::int from public.dog_files f where f.dog_id = d.id and f.kind = 'photo') as photos,
              (select count(*)::int from public.dog_files f where f.dog_id = d.id and f.kind = 'vaccine_record') as vaccines
         from public.dogs d where d.household_id = $1 and not d.archived order by d.created_at, d.name`,
      [householdId],
    )
  ).rows as DogRow[]
  return evaluateReadiness({
    householdId: h.id,
    intakeCompletedAt: h.completed_at,
    inServiceArea: h.in_service_area,
    hasLocation: h.lat != null && h.lng != null,
    distanceMiles: h.distance_miles_from_oakwood == null ? null : Number(h.distance_miles_from_oakwood),
    dogs,
  })
}

/** The dogs chosen for one visit, or why they cannot go. */
export function checkVisitDogs(r: Readiness, dogIds: readonly string[]): Result<DogReadiness[]> {
  if (!r.intakeComplete) return err(ErrorCode.INTAKE_INCOMPLETE, 'Finish every step of your profile before you book.')
  const unique = [...new Set(dogIds)]
  if (unique.length === 0) return err(ErrorCode.INVALID_INPUT, 'Choose a dog for this visit.')
  if (unique.length > MAX_DOGS_PER_VISIT) return err(ErrorCode.TOO_MANY_DOGS, `A visit takes up to ${MAX_DOGS_PER_VISIT} dogs. Book the others on another visit.`)
  const chosen: DogReadiness[] = []
  for (const id of unique) {
    const d = r.dogs.find((x) => x.id === id)
    if (!d) return err(ErrorCode.NOT_FOUND, 'That dog is not on your profile.')
    if (!d.ready) return err(ErrorCode.INTAKE_INCOMPLETE, `${d.name} needs ${d.missing.join(' and ')} before a walk.`)
    chosen.push(d)
  }
  return ok(chosen)
}
