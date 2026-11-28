'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { has } from '@/lib/env'
import { underLimit } from '@/lib/rateLimit'
import { addQuickDog, setDogArchived, updateDogSection, type DogSection } from './dogs'
import { confirmUpload, deleteDogFile, requestUpload } from './files'
import { revealHomeAccess, saveHomeAccess } from './homeAccess'
import { saveHouseholdCare, saveHouseholdDetails, saveIntakeStep } from './intake'

/**
 * Server actions for the intake wizard (A-05), the dog pages (O-08, O-09, P-10) and the household page
 * (O-14). Each one checks the owner session, then hands the raw input to the data layer, which validates
 * it with the zod schemas and runs as the owner under row-level security.
 */

const owner = async () => (await requireRole('owner')).userId
const slow = { ok: false as const, code: 'RATE_LIMITED', message: 'That is a lot of changes at once. Wait a minute and try again.' }
const limited = async (bucket: string, uid: string, max: number, windowS: number) => has.db() && !(await underLimit(bucket, uid, max, windowS))

export async function saveIntakeStepAction(step: number, input: unknown) {
  const uid = await owner()
  if (await limited('intake_save', uid, 120, 600)) return slow
  const r = await saveIntakeStep(uid, Number(step), input)
  if (r.ok) {
    revalidatePath('/welcome')
    revalidatePath('/app')
  }
  return r
}

export async function addDogAction(input: unknown) {
  const uid = await owner()
  if (await limited('dog_add', uid, 20, 3600)) return slow
  const r = await addQuickDog(uid, input)
  if (r.ok) revalidatePath('/app/dogs')
  return r
}

export async function updateDogAction(dogId: string, section: DogSection, input: unknown) {
  const uid = await owner()
  if (!['basics', 'health', 'behavior', 'care'].includes(section)) return { ok: false as const, code: 'INVALID_INPUT', message: 'Unknown section.' }
  if (await limited('dog_update', uid, 120, 600)) return slow
  const r = await updateDogSection(uid, String(dogId), section, input)
  if (r.ok) revalidatePath(`/app/dogs/${dogId}`)
  return r
}

export async function archiveDogAction(dogId: string, archived: boolean) {
  const uid = await owner()
  const r = await setDogArchived(uid, String(dogId), Boolean(archived))
  if (r.ok) revalidatePath('/app/dogs')
  return r
}

export async function requestUploadAction(input: unknown) {
  const uid = await owner()
  if (await limited('dog_upload', uid, 60, 3600)) return { ...slow, message: 'That is a lot of uploads. Try again in an hour.' }
  return requestUpload(uid, input)
}

export async function confirmUploadAction(input: unknown) {
  const uid = await owner()
  return confirmUpload(uid, input)
}

export async function deleteFileAction(fileId: string) {
  const uid = await owner()
  return deleteDogFile(uid, String(fileId))
}

export async function saveHomeAccessAction(input: unknown) {
  const uid = await owner()
  if (await limited('access_save', uid, 30, 600)) return slow
  const r = await saveHomeAccess(uid, input)
  if (r.ok) revalidatePath('/app/household')
  return r
}

export async function revealHomeAccessAction(field: string) {
  const uid = await owner()
  if (await limited('access_reveal', uid, 30, 600)) return { ...slow, message: 'Too many views. Try again in a few minutes.' }
  return revealHomeAccess(uid, String(field))
}

export async function saveHouseholdAction(input: unknown) {
  const uid = await owner()
  if (await limited('household_save', uid, 30, 600)) return slow
  const r = await saveHouseholdDetails(uid, input)
  if (r.ok) revalidatePath('/app/household')
  return r
}

export async function saveHouseholdCareAction(input: unknown) {
  const uid = await owner()
  if (await limited('household_save', uid, 30, 600)) return slow
  const r = await saveHouseholdCare(uid, input)
  if (r.ok) revalidatePath('/app/household')
  return r
}
