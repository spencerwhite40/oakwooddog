import 'server-only'
import { AGREEMENTS, INTAKE_STEP_COUNT, MIN_PHOTOS_PER_DOG, type AgreementKey } from '@opc/core/schemas'
import { getConfig } from '@/lib/config'
import type { Tx } from '@/lib/db'
import { loadLegal, type LegalSlug } from '@/lib/legal'

/**
 * intake_progress bookkeeping (WP-2.3). Steps 1, 6 and 7 are household steps, saved when the step is
 * saved. Steps 2, 4 and 5 are per dog (dog_steps), step 3 counts photos live, and step 8 needs every
 * agreement at the current version of its legal page. completed_at is set when all eight are done,
 * and cleared again if something reopens a step (a new dog, a deleted photo, a new terms version).
 */

export type Progress = { step: number; completed: number[]; completedAt: string | null }

const HOUSEHOLD_STEPS = [1, 6, 7]

let versionCache: { at: number; value: Record<AgreementKey, number> } | undefined

/** Current version of the legal page behind each agreement (apps/web/content/legal front matter). */
export async function agreementVersions(): Promise<Record<AgreementKey, number>> {
  if (versionCache && Date.now() - versionCache.at < 60_000) return versionCache.value
  const cfg = await getConfig()
  const docs = new Map<string, number>()
  for (const a of AGREEMENTS) if (!docs.has(a.doc)) docs.set(a.doc, (await loadLegal(a.doc as LegalSlug, cfg)).version)
  const value = Object.fromEntries(AGREEMENTS.map((a) => [a.key, docs.get(a.doc)!])) as Record<AgreementKey, number>
  versionCache = { at: Date.now(), value }
  return value
}

type Stored = { version?: number }
export function agreementsCurrent(stored: Record<string, Stored> | null | undefined, current: Record<AgreementKey, number>): boolean {
  return AGREEMENTS.every((a) => stored?.[a.key]?.version === current[a.key])
}

async function ensureRow(c: Tx, hh: string) {
  await c.query(`insert into public.intake_progress (household_id) values ($1) on conflict (household_id) do nothing`, [hh])
}

export async function markHouseholdStep(c: Tx, hh: string, step: number) {
  await ensureRow(c, hh)
  await c.query(
    `update public.intake_progress set completed_steps = (select array_agg(distinct s order by s) from unnest(completed_steps || $2::int) s)
      where household_id = $1`,
    [hh, step],
  )
}

export async function markDogStep(c: Tx, hh: string, dogId: string, step: number) {
  await ensureRow(c, hh)
  await c.query(
    `update public.intake_progress
        set dog_steps = jsonb_set(dog_steps, array[$2::text],
              (select coalesce(jsonb_agg(distinct v order by v), '[]'::jsonb)
                 from jsonb_array_elements(coalesce(dog_steps -> $2::text, '[]'::jsonb) || to_jsonb($3::int)) v))
      where household_id = $1`,
    [hh, dogId, step],
  )
}

export async function saveAgreements(c: Tx, hh: string, versions: Record<AgreementKey, number>) {
  await ensureRow(c, hh)
  const at = new Date().toISOString()
  const stored = Object.fromEntries(AGREEMENTS.map((a) => [a.key, { doc: a.doc, version: versions[a.key], acceptedAt: at }]))
  await c.query(`update public.intake_progress set agreement_versions = $2, agreements_accepted_at = now() where household_id = $1`, [hh, stored])
}

/** Works out which steps are done from what is saved, and writes step, completed_steps and completed_at. */
export async function recomputeProgress(c: Tx, hh: string): Promise<Progress> {
  await ensureRow(c, hh)
  const row = (
    await c.query(`select completed_steps, dog_steps, agreement_versions, completed_at from public.intake_progress where household_id = $1 for update`, [hh])
  ).rows[0]
  const dogs = (
    await c.query(
      `select d.id, (select count(*)::int from public.dog_files f where f.dog_id = d.id and f.kind = 'photo') as photos
         from public.dogs d where d.household_id = $1 and not d.archived`,
      [hh],
    )
  ).rows as { id: string; photos: number }[]
  const dogSteps = (row.dog_steps ?? {}) as Record<string, number[]>
  const done = new Set<number>((row.completed_steps as number[]).filter((s) => HOUSEHOLD_STEPS.includes(s)))
  if (dogs.length > 0) {
    for (const s of [2, 4, 5]) if (dogs.every((d) => dogSteps[d.id]?.includes(s))) done.add(s)
    if (dogs.every((d) => d.photos >= MIN_PHOTOS_PER_DOG)) done.add(3)
  }
  if (agreementsCurrent(row.agreement_versions, await agreementVersions())) done.add(8)
  const completed = [...done].sort((a, b) => a - b)
  const all = completed.length === INTAKE_STEP_COUNT
  const step = all ? INTAKE_STEP_COUNT : Array.from({ length: INTAKE_STEP_COUNT }, (_, i) => i + 1).find((n) => !done.has(n))!
  const r = await c.query(
    `update public.intake_progress
        set step = $2, completed_steps = $3,
            completed_at = case when $4::boolean then coalesce(completed_at, now()) else null end
      where household_id = $1 returning completed_at`,
    [hh, step, completed, all],
  )
  const at = r.rows[0].completed_at
  return { step, completed, completedAt: at ? new Date(at).toISOString() : null }
}
