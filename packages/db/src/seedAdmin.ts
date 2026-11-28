import type { ClientBase } from 'pg'

export type CreateAuthUser = (u: { email: string; password: string }) => Promise<string>

/**
 * WP-1.7: make the first admin from ADMIN_EMAIL and ADMIN_PASSWORD. Safe to run again: an existing
 * account with that email is promoted, not duplicated. The sign-up trigger never grants admin, so the role
 * is set here, and the household the trigger made for a new owner row is removed.
 */
export async function seedAdmin(db: ClientBase, email: string, password: string, createAuthUser?: CreateAuthUser): Promise<{ id: string; created: boolean }> {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('ADMIN_EMAIL is not an email address')
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters')
  const found = (await db.query(`select id from auth.users where lower(email) = lower($1)`, [email])).rows[0] as { id: string } | undefined
  let id = found?.id
  const created = !id
  if (!id) {
    if (createAuthUser) id = await createAuthUser({ email, password })
    else {
      id = (
        await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Admin"}'::jsonb) returning id`, [email])
      ).rows[0].id as string
    }
  }
  await db.query(`update public.profiles set role = 'admin', status = 'active' where id = $1`, [id])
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
  return { id, created }
}
