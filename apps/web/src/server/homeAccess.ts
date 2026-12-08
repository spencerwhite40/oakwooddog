import 'server-only'
import { decrypt, encrypt, keyringFromEnv, type Keyring } from '@opc/core/crypto'
import {
  ACCESS_REQUIRED,
  SECRET_ACCESS_COLUMNS,
  SECRET_ACCESS_FIELDS,
  SECRET_ACCESS_LABELS,
  fieldErrors,
  intakeHomeAccess,
  maskSecret,
  type SecretAccessField,
} from '@opc/core/schemas'
import { withService, withUser, type Tx } from '@/lib/db'
import { householdId } from '@/lib/owner'

/**
 * Home access (WP-2.5). Every sensitive field is encrypted here, on the server, with ACCESS_KEY before it
 * is written; the database only ever holds `v1:` ciphertext. Owners see masked values and can reveal one
 * at a time; each reveal writes an audit_log row. Plaintext never goes into a list, the board or chat.
 */

export type AccessMethod = 'owner_home' | 'key_hidden' | 'lockbox' | 'smart_lock' | 'garage_code' | 'door_code' | 'other'
export type MaskedSecret = { saved: boolean; masked: string | null }
export type HomeAccessView = {
  method: AccessMethod
  secrets: Record<SecretAccessField, MaskedSecret>
  parkingNotes: string | null
  petLocationInHome: string | null
  leashLocation: string | null
  wasteBagsLocation: string | null
  waterFoodLocation: string | null
  otherPetsNotes: string | null
  accessTestedAt: string | null
  /** Null until the owner has chosen how the walker gets in (asked on the first booking). */
  setAt: string | null
  /** False when ACCESS_KEY is missing: saved values cannot be read or written until it is set. */
  keyReady: boolean
}
export type AccessResult<T = undefined> = { ok: true; data: T } | { ok: false; code: string; message: string; errors?: Record<string, string> }

function ring(): Keyring | null {
  try {
    return keyringFromEnv(process.env)
  } catch {
    return null
  }
}

const NOT_READY = { ok: false as const, code: 'NOT_CONFIGURED', message: 'Home access details cannot be saved yet. Please contact us and we will set this up.' }

const SECRET_COLS = SECRET_ACCESS_FIELDS.map((f) => SECRET_ACCESS_COLUMNS[f]).join(', ')

async function readRow(c: Tx, hh: string) {
  return (
    await c.query(
      `select method, ${SECRET_COLS}, parking_notes, pet_location_in_home, leash_location, waste_bags_location, water_food_location,
              other_pets_notes, access_tested_at, access_set_at from public.home_access where household_id = $1`,
      [hh],
    )
  ).rows[0]
}

/** The owner's access details, with every secret masked. */
export async function loadHomeAccess(uid: string): Promise<HomeAccessView | null> {
  const r = await withUser(uid, async (c) => {
    const hh = await householdId(c)
    return hh ? ((await readRow(c, hh)) ?? {}) : null
  })
  if (!r) return null
  const k = ring()
  const secrets = {} as Record<SecretAccessField, MaskedSecret>
  for (const f of SECRET_ACCESS_FIELDS) {
    const v = r[SECRET_ACCESS_COLUMNS[f]] as string | null | undefined
    let masked: string | null = null
    if (v) {
      try {
        masked = k ? maskSecret(decrypt(v, k)) : '••••'
      } catch {
        masked = '••••'
      }
    }
    secrets[f] = { saved: Boolean(v), masked }
  }
  return {
    method: r.method ?? 'owner_home',
    secrets,
    parkingNotes: r.parking_notes ?? null,
    petLocationInHome: r.pet_location_in_home ?? null,
    leashLocation: r.leash_location ?? null,
    wasteBagsLocation: r.waste_bags_location ?? null,
    waterFoodLocation: r.water_food_location ?? null,
    otherPetsNotes: r.other_pets_notes ?? null,
    accessTestedAt: r.access_tested_at ? new Date(r.access_tested_at).toISOString() : null,
    setAt: r.access_set_at ? new Date(r.access_set_at).toISOString() : null,
    keyReady: k != null,
  }
}

/**
 * Save the access step. New secret values are encrypted; fields in `clear` are removed; secrets left out
 * keep what is saved. The method's own detail (the lockbox code for a lockbox) must end up saved.
 */
export async function saveHomeAccess(uid: string, input: unknown): Promise<AccessResult> {
  const p = intakeHomeAccess.safeParse(input)
  if (!p.success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the highlighted fields.', errors: fieldErrors(p.error) }
  const k = ring()
  if (!k) return NOT_READY
  const d = p.data
  const hh = await withUser(uid, householdId)
  if (!hh) return { ok: false, code: 'NOT_FOUND', message: 'We could not find your household.' }
  const current = await withUser(uid, (c) => readRow(c, hh))

  const next: Record<string, string | null> = {}
  const changed: SecretAccessField[] = []
  for (const f of SECRET_ACCESS_FIELDS) {
    const col = SECRET_ACCESS_COLUMNS[f]
    const fresh = d.secrets[f]
    if (fresh) {
      next[col] = encrypt(fresh, k)
      changed.push(f)
    } else if (d.clear.includes(f)) {
      next[col] = null
      if (current?.[col]) changed.push(f)
    } else next[col] = current?.[col] ?? null
  }
  const errors: Record<string, string> = {}
  for (const f of ACCESS_REQUIRED[d.method]) {
    if (!next[SECRET_ACCESS_COLUMNS[f]]) errors[`secrets.${f}`] = `Add the ${SECRET_ACCESS_LABELS[f].toLowerCase()} so your walker can get in`
  }
  if (Object.keys(errors).length) return { ok: false, code: 'INVALID_INPUT', message: 'Check the highlighted fields.', errors }

  const cols = SECRET_ACCESS_FIELDS.map((f) => SECRET_ACCESS_COLUMNS[f])
  const values = cols.map((c) => next[c])
  // Owners can read home_access but not write it (0008): rows are written only here, by the server, after
  // encryption and after the household id above was read as the owner, so this writes their own row only.
  await withService((c) =>
    c.query(
      `insert into public.home_access (household_id, method, ${cols.join(', ')}, parking_notes, pet_location_in_home, leash_location,
                                       waste_bags_location, water_food_location, access_set_at, access_confirmed_at)
       values ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}, $10, $11, $12, $13, $14, now(), now())
       on conflict (household_id) do update set method = excluded.method, access_set_at = now(), access_confirmed_at = now(),
         ${cols.map((c) => `${c} = excluded.${c}`).join(', ')},
         parking_notes = excluded.parking_notes, pet_location_in_home = excluded.pet_location_in_home, leash_location = excluded.leash_location,
         waste_bags_location = excluded.waste_bags_location, water_food_location = excluded.water_food_location`,
      [hh, d.method, ...values, d.parkingNotes, d.petLocationInHome, d.leashLocation, d.wasteBagsLocation, d.waterFoodLocation],
    ),
  )
  // Names of the changed fields only, never the values.
  await withUser(uid, (c) =>
    c.query(`select public.write_audit('home_access_update', 'home_access', $1, null, $2, 'owner saved access details')`, [
      hh,
      JSON.stringify({ method: d.method, changed }),
    ]),
  )
  return { ok: true, data: undefined }
}

/** Step 6 keeps "other pets in the home" on the same row; it is not secret but the row is server-written. */
export async function saveOtherPets(uid: string, hh: string, note: string | null) {
  const mine = await withUser(uid, householdId)
  if (mine !== hh) throw new Error('household mismatch')
  // Server write for the same reason as saveHomeAccess: owners have read-only access to home_access.
  await withService((c) =>
    c.query(
      `insert into public.home_access (household_id, other_pets_notes) values ($1, $2)
       on conflict (household_id) do update set other_pets_notes = excluded.other_pets_notes`,
      [hh, note],
    ),
  )
}

/** "Show": decrypts one saved value for its owner and records the view in the audit log. */
export async function revealHomeAccess(uid: string, field: string): Promise<AccessResult<{ value: string | null }>> {
  if (!(SECRET_ACCESS_FIELDS as readonly string[]).includes(field)) return { ok: false, code: 'INVALID_INPUT', message: 'Unknown field.' }
  const f = field as SecretAccessField
  const k = ring()
  if (!k) return NOT_READY
  return withUser(uid, async (c) => {
    const hh = await householdId(c)
    if (!hh) return { ok: false, code: 'NOT_FOUND', message: 'We could not find your household.' }
    const v = (await c.query(`select ${SECRET_ACCESS_COLUMNS[f]} as v from public.home_access where household_id = $1`, [hh])).rows[0]?.v as string | undefined
    await c.query(`select public.write_audit('home_access_view', 'home_access', $1, null, $2, 'owner viewed an access detail')`, [hh, JSON.stringify({ field: f })])
    return { ok: true, data: { value: v ? decrypt(v, k) : null } }
  })
}

/** True once the owner has set up home access; every booking needs it. */
export async function accessIsSet(c: Tx, hh: string): Promise<boolean> {
  return (await c.query(`select 1 from public.home_access where household_id = $1 and access_set_at is not null`, [hh])).rowCount === 1
}

/** The owner said, while booking, that the saved access details are still right. */
export async function confirmAccess(uid: string): Promise<boolean> {
  const hh = await withUser(uid, householdId)
  if (!hh) return false
  return withService(async (c) => {
    const r = await c.query(`update public.home_access set access_confirmed_at = now() where household_id = $1 and access_set_at is not null`, [hh])
    return r.rowCount === 1
  })
}
