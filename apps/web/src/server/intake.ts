import 'server-only'
import {
  AGREEMENTS,
  MAX_ACTIVE_DOGS,
  fieldErrors,
  householdCare,
  intakeAgreements,
  intakeBehavior,
  intakeHealth,
  intakeHousehold,
  intakePets,
  intakeWalks,
  type AgreementKey,
} from '@opc/core/schemas'
import { getConfig } from '@/lib/config'
import { withService, withUser, type Tx } from '@/lib/db'
import { placeAddress } from '@/lib/geocode'
import { matchAddress } from '@/lib/oakwoodAddresses'
import { householdId } from '@/lib/owner'
import { activeDogs, writeBasics, writeBehavior, writeCare, writeHealth, type Dog } from './dogs'
import { listFilesFor, type DogFileView } from './files'
import { loadHomeAccess, saveHomeAccess, saveOtherPets, type HomeAccessView } from './homeAccess'
import {
  agreementVersions,
  agreementsCurrent,
  markDogStep,
  markHouseholdStep,
  recomputeProgress,
  saveAgreements,
  type Progress,
} from './intakeProgress'

/** A-05 owner intake wizard (WP-2.3): load everything for /welcome, and save one step at a time. */

export type AreaStatus = { kind: 'inside' } | { kind: 'outside'; feeCents: number } | { kind: 'unknown' }

export type HouseholdView = {
  firstName: string
  lastName: string
  phone: string
  email: string | null
  address1: string
  address2: string
  city: string
  state: string
  zip: string
  emergencyContactName: string
  emergencyContactPhone: string
  emergencyVetAuthorized: boolean
  emergencyVetLimitCents: number
  preferredService: 'walk30' | 'walk60' | 'checkin15' | null
  preferredTimes: string
  routePreferences: string
  preferredContactTimes: string
  area: AreaStatus
  distanceMiles: number | null
}

export type IntakeData = {
  householdId: string
  progress: Progress
  household: HouseholdView
  dogs: Dog[]
  files: DogFileView[]
  access: HomeAccessView | null
  agreements: Record<AgreementKey, boolean>
}

export type StepResult =
  | { ok: true; progress: Progress; area?: AreaStatus }
  | { ok: false; code: string; message: string; errors?: Record<string, string> }

const invalid = (errors: Record<string, string>): StepResult => ({ ok: false, code: 'INVALID_INPUT', message: 'Check the highlighted fields.', errors })
const fail = (code: string, message: string): StepResult => ({ ok: false, code, message })

async function readHousehold(c: Tx, uid: string, hh: string): Promise<HouseholdView> {
  const p = (await c.query(`select first_name, last_name, phone, email from public.profiles where id = $1`, [uid])).rows[0] ?? {}
  const h = (
    await c.query(
      `select address1, address2, city, state, zip, emergency_contact_name, emergency_contact_phone, emergency_vet_authorized,
              emergency_vet_limit_cents, preferred_service, preferred_times, route_preferences, preferred_contact_times,
              lat, in_service_area, distance_miles_from_oakwood
         from public.households where id = $1`,
      [hh],
    )
  ).rows[0]
  const cfg = await getConfig()
  const area: AreaStatus =
    h.lat == null ? { kind: 'unknown' } : h.in_service_area ? { kind: 'inside' } : { kind: 'outside', feeCents: cfg.surcharges.outOfAreaCents }
  return {
    firstName: p.first_name ?? '',
    lastName: p.last_name ?? '',
    phone: p.phone ?? '',
    email: p.email ?? null,
    address1: h.address1 ?? '',
    address2: h.address2 ?? '',
    city: h.city ?? 'Oakwood',
    state: h.state ?? 'OH',
    zip: h.zip ?? '',
    emergencyContactName: h.emergency_contact_name ?? '',
    emergencyContactPhone: h.emergency_contact_phone ?? '',
    emergencyVetAuthorized: h.emergency_vet_authorized,
    emergencyVetLimitCents: h.emergency_vet_limit_cents,
    preferredService: h.preferred_service,
    preferredTimes: h.preferred_times ?? '',
    routePreferences: h.route_preferences ?? '',
    preferredContactTimes: h.preferred_contact_times ?? '',
    area,
    distanceMiles: h.distance_miles_from_oakwood == null ? null : Number(h.distance_miles_from_oakwood),
  }
}

export async function loadHousehold(uid: string): Promise<{ householdId: string; household: HouseholdView } | null> {
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    return hh ? { householdId: hh, household: await readHousehold(c, uid, hh) } : null
  })
}

export async function loadIntake(uid: string): Promise<IntakeData | null> {
  const base = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return null
    const progress = await recomputeProgress(c, hh)
    const household = await readHousehold(c, uid, hh)
    const dogs = await activeDogs(c, hh)
    const stored = (await c.query(`select agreement_versions from public.intake_progress where household_id = $1`, [hh])).rows[0]?.agreement_versions ?? {}
    return { hh, progress, household, dogs, stored }
  })
  if (!base) return null
  const versions = await agreementVersions()
  const current = agreementsCurrent(base.stored, versions)
  return {
    householdId: base.hh,
    progress: base.progress,
    household: base.household,
    dogs: base.dogs,
    files: await listFilesFor(uid, base.dogs.map((d) => d.id)),
    access: await loadHomeAccess(uid),
    agreements: Object.fromEntries(AGREEMENTS.map((a) => [a.key, current || base.stored?.[a.key]?.version === versions[a.key]])) as Record<AgreementKey, boolean>,
  }
}

// ---------- address check (step 1 and O-14) ----------

/**
 * Geocodes the address and stores where it is. These household columns are server-set (the 0001 trigger
 * refuses them from the owner), so the write uses the service role, for the owner's own household id only.
 * Outside the area is never a refusal: it means the out-of-area fee. Without a geocoder the address waits
 * for a person to check it.
 */
export async function checkHouseholdArea(hh: string, address: string): Promise<AreaStatus> {
  const cfg = await getConfig()
  const a = await placeAddress(address, cfg)
  await withService((c) =>
    c.query(`update public.households set lat = $2, lng = $3, distance_miles_from_oakwood = $4, in_service_area = $5 where id = $1`, [
      hh,
      a.lat,
      a.lng,
      a.distanceMiles,
      a.inServiceArea ?? false,
    ]),
  )
  await syncAddressTask(hh, a.located, address)
  if (!a.located) return { kind: 'unknown' }
  return a.inServiceArea ? { kind: 'inside' } : { kind: 'outside', feeCents: cfg.surcharges.outOfAreaCents }
}

/**
 * An address the map could not place blocks booking until a person confirms it, so it opens one admin task
 * (D-11, "Confirm address"); once the address is placed, by the map or by hand, the task closes itself.
 */
export async function syncAddressTask(hh: string, located: boolean, address: string): Promise<void> {
  await withService(async (c) => {
    if (located) {
      await c.query(`update public.admin_tasks set status = 'done', resolved_at = now() where kind = 'address_check' and household_id = $1 and status = 'open'`, [hh])
      return
    }
    await c.query(
      `insert into public.admin_tasks (kind, household_id, title, note)
       select 'address_check', $1, 'Confirm a client address', $2
       where not exists (select 1 from public.admin_tasks where kind = 'address_check' and household_id = $1 and status = 'open')`,
      [hh, `The map could not place ${address}. Booking stays closed for this client until you confirm where they live (Customers, then their page).`],
    )
  })
}

const addressLine = (h: { address1: string; address2?: string | null; city: string; state: string; zip: string }) =>
  [h.address1, h.address2, `${h.city}, ${h.state} ${h.zip}`].filter(Boolean).join(', ')

/** Step 1 and the O-14 household form share this. */
export async function saveHouseholdDetails(uid: string, input: unknown): Promise<StepResult & { addressChanged?: boolean }> {
  const p = intakeHousehold.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  const d = { ...p.data }
  // Oakwood homes only: the address must be on the City of Oakwood list, and is saved in the list's spelling.
  const home = matchAddress(d.address1, d.address2 ?? '')
  if ((await getConfig()).service.oakwoodOnly) {
    if (!home) return invalid({ address1: 'We serve homes in the City of Oakwood only for now. Start typing your street and pick your home from the list.' })
  }
  if (home) Object.assign(d, { address1: home.line, address2: home.unit || d.address2, city: 'Oakwood', state: 'OH', zip: home.zip })
  const saved = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return null
    const before = (await c.query(`select address1, address2, city, state, zip, lat from public.households where id = $1`, [hh])).rows[0]
    await c.query(`update public.profiles set first_name = $2, last_name = $3, phone = $4 where id = $1`, [uid, d.firstName, d.lastName, d.phone])
    await c.query(
      `update public.households set address1 = $2, address2 = $3, city = $4, state = $5, zip = $6,
              emergency_contact_name = $7, emergency_contact_phone = $8 where id = $1`,
      [hh, d.address1, d.address2, d.city, d.state, d.zip, d.emergencyContactName, d.emergencyContactPhone],
    )
    const changed = before.address1 == null || addressLine(before) !== addressLine(d)
    const future = changed
      ? (await c.query(`select count(*)::int n from public.shifts where household_id = $1 and state in ('open','claimed') and scheduled_start > now()`, [hh])).rows[0].n
      : 0
    await markHouseholdStep(c, hh, 1)
    return { hh, changed: changed || before.lat == null, future }
  })
  if (!saved) return fail('NOT_FOUND', 'We could not find your household.')
  const area = saved.changed ? await checkHouseholdArea(saved.hh, addressLine(d)) : undefined
  if (saved.future > 0) {
    // Upcoming walks were priced for the old address; admin reviews them (owners cannot write admin_tasks).
    await withService((c) =>
      c.query(`insert into public.admin_tasks (kind, household_id, note, created_by) values ('address_change', $1, $2, $3)`, [
        saved.hh,
        `Address changed with ${saved.future} upcoming visit(s). Check the service area and fees.`,
        uid,
      ]),
    )
  }
  const progress = await withUser(uid, (c) => recomputeProgress(c, saved.hh))
  return { ok: true, progress, area, addressChanged: saved.changed }
}

// ---------- the wizard ----------

/** Saves one step. Required fields are enforced here with the zod schemas, whatever the browser sent. */
export async function saveIntakeStep(uid: string, step: number, input: unknown): Promise<StepResult> {
  switch (step) {
    case 1:
      return saveHouseholdDetails(uid, input)
    case 2:
      return savePets(uid, input)
    case 3:
      return checkPhotos(uid)
    case 4:
      return saveHealth(uid, input)
    case 5:
      return saveBehavior(uid, input)
    case 6:
      return saveWalks(uid, input)
    case 7: {
      const r = await saveHomeAccess(uid, input)
      if (!r.ok) return r
      return withUser(uid, async (c) => {
        const hh = (await householdId(c))!
        await markHouseholdStep(c, hh, 7)
        return { ok: true, progress: await recomputeProgress(c, hh) }
      })
    }
    case 8:
      return saveAgreementsStep(uid, input)
    default:
      return fail('INVALID_INPUT', 'Unknown step.')
  }
}

async function savePets(uid: string, input: unknown): Promise<StepResult> {
  const p = intakePets.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  return withUser<StepResult>(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    const ids: string[] = []
    for (const [i, d] of p.data.dogs.entries()) {
      const id = await writeBasics(c, hh, d)
      if (!id) return invalid({ [`dogs.${i}.name`]: 'We could not find this dog. Reload the page and try again.' })
      ids.push(id)
    }
    const n = (await c.query(`select count(*)::int n from public.dogs where household_id = $1 and not archived`, [hh])).rows[0].n
    if (n > MAX_ACTIVE_DOGS) throw Object.assign(new Error('dog limit'), { limit: true })
    for (const id of ids) await markDogStep(c, hh, id, 2)
    return { ok: true, progress: await recomputeProgress(c, hh) }
  }).catch((e) => {
    if ((e as { limit?: boolean }).limit) return fail('DOG_LIMIT', `You can have up to ${MAX_ACTIVE_DOGS} dogs on your account.`)
    throw e
  })
}

async function checkPhotos(uid: string): Promise<StepResult> {
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    const progress = await recomputeProgress(c, hh)
    if (!progress.completed.includes(3)) return fail('PHOTOS_NEEDED', 'Add at least 3 photos of each dog to continue.')
    return { ok: true, progress }
  })
}

/** Every active dog must be in the step's list, so a dog cannot be skipped. */
async function dogsCovered(c: Tx, hh: string, ids: string[]): Promise<boolean> {
  const active = (await activeDogs(c, hh)).map((d) => d.id)
  return active.length > 0 && active.every((id) => ids.includes(id)) && ids.every((id) => active.includes(id))
}

async function saveHealth(uid: string, input: unknown): Promise<StepResult> {
  const p = intakeHealth.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    if (!(await dogsCovered(c, hh, p.data.dogs.map((d) => d.id)))) return fail('INVALID_INPUT', 'Fill this in for each of your dogs.')
    for (const d of p.data.dogs) {
      await writeHealth(c, hh, d)
      await markDogStep(c, hh, d.id, 4)
    }
    const e = p.data.emergency
    await c.query(`update public.households set emergency_vet_authorized = $2, emergency_vet_limit_cents = $3 where id = $1`, [
      hh,
      e.emergencyVetAuthorized,
      e.emergencyVetAuthorized ? e.emergencyVetLimitCents : 0,
    ])
    return { ok: true, progress: await recomputeProgress(c, hh) }
  })
}

async function saveBehavior(uid: string, input: unknown): Promise<StepResult> {
  const p = intakeBehavior.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    if (!(await dogsCovered(c, hh, p.data.dogs.map((d) => d.id)))) return fail('INVALID_INPUT', 'Fill this in for each of your dogs.')
    for (const d of p.data.dogs) {
      await writeBehavior(c, hh, d)
      await markDogStep(c, hh, d.id, 5)
    }
    return { ok: true, progress: await recomputeProgress(c, hh) }
  })
}

async function saveWalks(uid: string, input: unknown): Promise<StepResult> {
  const p = intakeWalks.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  const d = p.data
  const hh = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return null
    await c.query(`update public.households set preferred_service = $2, preferred_times = $3, route_preferences = $4 where id = $1`, [
      hh,
      d.preferredService ?? null,
      d.preferredTimes,
      d.routePreferences,
    ])
    for (const dog of d.dogs) await writeCare(c, hh, dog)
    return hh
  })
  if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
  await saveOtherPets(uid, hh, d.otherPetsNotes)
  return withUser(uid, async (c) => {
    await markHouseholdStep(c, hh, 6)
    return { ok: true, progress: await recomputeProgress(c, hh) }
  })
}

async function saveAgreementsStep(uid: string, input: unknown): Promise<StepResult> {
  const p = intakeAgreements.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  const versions = await agreementVersions()
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    await saveAgreements(c, hh, versions)
    return { ok: true, progress: await recomputeProgress(c, hh) }
  })
}

/** O-14: one vet for every active dog, emergency vet care, and preferred contact times. */
export async function saveHouseholdCare(uid: string, input: unknown): Promise<StepResult> {
  const p = householdCare.safeParse(input)
  if (!p.success) return invalid(fieldErrors(p.error))
  const d = p.data
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return fail('NOT_FOUND', 'We could not find your household.')
    await c.query(
      `update public.households set emergency_vet_authorized = $2, emergency_vet_limit_cents = $3, preferred_contact_times = $4 where id = $1`,
      [hh, d.emergencyVetAuthorized, d.emergencyVetAuthorized ? d.emergencyVetLimitCents : 0, d.preferredContactTimes],
    )
    if (d.vetName) {
      await c.query(`update public.dogs set vet_name = $2, vet_phone = $3 where household_id = $1 and not archived`, [hh, d.vetName, d.vetPhone])
    }
    return { ok: true, progress: await recomputeProgress(c, hh) }
  })
}
