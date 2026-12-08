import type { ClientBase } from 'pg'

export type CreateAuthUser = (u: { email: string; password: string }) => Promise<string>

/**
 * WP-1.7: make the first admin from ADMIN_EMAIL and ADMIN_PASSWORD. Safe to run again: an existing
 * account with that email is promoted, not duplicated. The sign-up trigger never grants admin, so the role
 * is set here, and the household the trigger made for a new owner row is removed.
 */
export interface SeedAdminOptions {
  /** The name owners see on their walks when this admin walks. */
  firstName?: string
  lastName?: string
  /**
   * Solo launch (the seed:admin command turns it on): the admin is also the only walker. Gives the account an approved walker profile
   * and turns on config solo.enabled, so every new walk is claimed for them as it is booked.
   */
  walks?: boolean
  /** Where the walking admin starts from (drive times, distance limits). Defaults to the middle of Oakwood. */
  home?: { lat: number; lng: number }
}

/** Default working hours for a walking admin who has set none: 6:00 AM to 10:00 PM, every day. */
export const DEFAULT_HOURS = { start: '06:00', end: '22:00' }
export const OAKWOOD_MIDDLE = { lat: 39.7253, lng: -84.1741 }

export async function seedAdmin(
  db: ClientBase,
  email: string,
  password: string,
  createAuthUser?: CreateAuthUser,
  opts: SeedAdminOptions = {},
): Promise<{ id: string; created: boolean; walks: boolean }> {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new Error('ADMIN_EMAIL is not an email address')
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters')
  const found = (
    await db.query(`select id from auth.users where lower(email) = lower($1)`, [email])
  ).rows[0] as { id: string } | undefined
  let id = found?.id
  const created = !id
  if (!id) {
    if (createAuthUser) id = await createAuthUser({ email, password })
    else {
      id = (
        await db.query(
          `insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Admin"}'::jsonb) returning id`,
          [email],
        )
      ).rows[0].id as string
    }
  }
  await db.query(`update public.profiles set role = 'admin', status = 'active' where id = $1`, [id])
  const first = opts.firstName?.trim()
  const last = opts.lastName?.trim()
  if (first) await db.query(`update public.profiles set first_name = $2 where id = $1`, [id, first])
  if (last) await db.query(`update public.profiles set last_name = $2 where id = $1`, [id, last])
  const walks = opts.walks ?? false
  if (walks) await makeAdminWalker(db, id, opts.home)
  await db.query(
    `delete from public.households h where h.owner_id = $1
       and not exists (select 1 from public.dogs d where d.household_id = h.id)
       and not exists (select 1 from public.orders o where o.household_id = h.id)`,
    [id],
  )
  await db.query(
    `insert into public.audit_log (actor_id, action, entity, entity_id, reason)
     values (null, 'seed_admin', 'profile', $1, 'ADMIN_EMAIL seed')`,
    [id],
  )
  return { id, created, walks }
}

/**
 * Solo launch: make an admin the business's only walker. Gives the account an approved walker profile,
 * turns on solo mode, and fills working hours and a home only where none are set. Safe to run again.
 * Used by the seed:admin command and by the dashboard's "Set me up as the walker" button.
 */
export async function makeAdminWalker(
  db: ClientBase,
  id: string,
  home?: { lat: number; lng: number },
): Promise<void> {
  await db.query(
    `insert into public.walker_profiles (user_id, approved_at, approved_by, agreement_version, agreement_signed_at, training_completed_at, training_version, is_oakwood_resident)
     values ($1, now(), $1, coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1), now(), now(), coalesce(public.cfg_int('training', 'version'), 1), true)
     on conflict (user_id) do update set
       approved_at = coalesce(public.walker_profiles.approved_at, now()),
       agreement_version = excluded.agreement_version,
       training_completed_at = coalesce(public.walker_profiles.training_completed_at, now()),
       training_version = excluded.training_version`,
    [id],
  )
  await db.query(
    `update public.config set value = jsonb_set(value, '{enabled}', 'true') where key = 'solo'`,
  )
  // Without hours and a home the booking guard cannot use this walker, so nothing would be bookable.
  // Fill only what is missing; hours or a home set in the walker app are kept.
  const at = home ?? OAKWOOD_MIDDLE
  await db.query(
    `update public.walker_profiles set home_lat = coalesce(home_lat, $2), home_lng = coalesce(home_lng, $3) where user_id = $1`,
    [id, at.lat, at.lng],
  )
  await db.query(
    `insert into public.availability (walker_id, weekday, start_local_time, end_local_time)
     select $1, d, $2::time, $3::time from generate_series(0, 6) d
      where not exists (select 1 from public.availability a where a.walker_id = $1)`,
    [id, DEFAULT_HOURS.start, DEFAULT_HOURS.end],
  )
}
