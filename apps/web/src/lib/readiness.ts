import 'server-only'
import type { SizeClass } from '@opc/config'
import { ErrorCode, err, ok, type Result } from '@opc/core'
import type { Tx } from './db'

/**
 * Booking readiness (WP-2.3, WP-2.4, WP-2.7), worked out on the server from the data itself.
 *
 * intake_progress.completed_at is never trusted: owners can write that row under row-level security. Intake
 * counts as complete when the household has at least one dog, every dog has at least 3 photos, and the
 * owner has accepted the current owner terms (agreement_versions.ownerTerms at or above config
 * legal.ownerTermsVersion). Booking then also needs, for each dog on the visit, a vaccine record and a
 * weight (for its size class); intake does not demand the vaccine record, so this guard enforces it.
 * A visit takes at most 2 dogs, so a household with more than 2 dogs books them on separate visits.
 * This check stands alone and does not depend on the intake module's progress helper.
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
  /** Derived from dogs, photos and accepted terms, never from intake_progress.completed_at. */
  intakeComplete: boolean
  /** What intake still needs, in owner words. */
  intakeMissing: string[]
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
  termsAcceptedAt: Date | string | null
  termsVersion: number | null
  currentTermsVersion: number
  inServiceArea: boolean
  hasLocation: boolean
  distanceMiles: number | null
  dogs: DogRow[]
}): Readiness {
  const dogs = input.dogs.map(evaluateDog)
  const intakeMissing: string[] = []
  if (dogs.length === 0) intakeMissing.push('Add your dog to your profile.')
  const fewPhotos = dogs.filter((d) => d.photoCount < MIN_DOG_PHOTOS)
  if (fewPhotos.length) intakeMissing.push(`Add ${MIN_DOG_PHOTOS} photos of ${fewPhotos.map((d) => d.name).join(' and ')}.`)
  if (!input.termsAcceptedAt || (input.termsVersion ?? 0) < input.currentTermsVersion) intakeMissing.push('Accept the current terms on the last step of your profile.')
  const intakeComplete = intakeMissing.length === 0
  const blockers = [...intakeMissing]
  if (intakeComplete && !dogs.some((d) => d.ready)) blockers.push('Each dog needs a vaccine record before the first walk.')
  return {
    householdId: input.householdId,
    intakeComplete,
    intakeMissing,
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
      `select h.id, h.in_service_area, h.lat, h.lng, h.distance_miles_from_oakwood, ip.agreements_accepted_at,
              -- The intake wizard stores each agreement as {version} under its key (service_terms is the owner
              -- terms); older rows and the seed carry a bare ownerTerms number.
              coalesce(
                case when jsonb_typeof(ip.agreement_versions -> 'ownerTerms') = 'number' then (ip.agreement_versions ->> 'ownerTerms')::numeric end,
                case when jsonb_typeof(ip.agreement_versions -> 'service_terms' -> 'version') = 'number' then (ip.agreement_versions -> 'service_terms' ->> 'version')::numeric end
              ) as terms_version,
              coalesce(public.cfg_int('legal', 'ownerTermsVersion'), 1) as current_terms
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
    termsAcceptedAt: h.agreements_accepted_at,
    termsVersion: h.terms_version == null ? null : Number(h.terms_version),
    currentTermsVersion: Number(h.current_terms),
    inServiceArea: h.in_service_area,
    hasLocation: h.lat != null && h.lng != null,
    distanceMiles: h.distance_miles_from_oakwood == null ? null : Number(h.distance_miles_from_oakwood),
    dogs,
  })
}

/** The dogs chosen for one visit, or why they cannot go. */
export function checkVisitDogs(r: Readiness, dogIds: readonly string[]): Result<DogReadiness[]> {
  if (!r.intakeComplete) return err(ErrorCode.INTAKE_INCOMPLETE, `Finish your profile before you book. ${r.intakeMissing[0] ?? ''}`.trim())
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
