import { readdirSync, readFileSync } from 'node:fs'
import type pg from 'pg'

/**
 * Production and staging migrations, for a real Supabase project (Postgres with Supabase's auth and storage
 * schemas). Applies each file in supabase/migrations that has not run yet, in name order, one transaction per
 * file, and records it in public.opc_migrations. Never seeds anything.
 *
 * Refuses:
 * - a database with no `auth.users` (not a Supabase project, so sign-in and file storage could not work);
 * - the password-gated test copy (it holds demo households and walkers, which must never go live).
 * A project whose tables were made earlier with `supabase db push` is picked up from Supabase's own list.
 */
export type MigrateResult = { applied: string[]; skipped: number }

export function migrationFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
}

export async function migrate(c: pg.Client | pg.PoolClient, dir: string, log: (m: string) => void = () => {}): Promise<MigrateResult> {
  const one = async (sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0] as Record<string, unknown> | undefined
  const files = migrationFiles(dir)

  if (!(await one(`select to_regclass('auth.users') is not null as ok`))?.ok) {
    throw new Error('This database has no auth.users table, so it is not a Supabase project. Use the Supabase connection string for DATABASE_URL.')
  }
  if ((await one(`select to_regclass('public.opc_test_bootstrap') is not null as ok`))?.ok) {
    throw new Error('This is the test copy (it has demo data). Point DATABASE_URL at the production Supabase database instead.')
  }

  await c.query(`create table if not exists public.opc_migrations (name text primary key, applied_at timestamptz not null default now())`)
  await c.query(`alter table public.opc_migrations enable row level security`)
  let applied = new Set((await c.query(`select name from public.opc_migrations`)).rows.map((r) => r.name as string))

  // Tables already there but nothing recorded: take Supabase CLI's own record if it has one.
  if (applied.size === 0 && (await one(`select to_regclass('public.profiles') is not null as ok`))?.ok) {
    const cli = (await one(`select to_regclass('supabase_migrations.schema_migrations') is not null as ok`))?.ok
    if (!cli) throw new Error('The database already has tables but no record of which migrations ran. Check it by hand before migrating.')
    const versions = new Set((await c.query(`select version from supabase_migrations.schema_migrations`)).rows.map((r) => String(r.version)))
    const known = files.filter((f) => versions.has(f.split('_')[0]!))
    await c.query(`insert into public.opc_migrations (name) select unnest($1::text[]) on conflict do nothing`, [known])
    applied = new Set(known)
    log(`Found ${known.length} migrations applied by the Supabase CLI.`)
  }

  const fresh = files.filter((f) => !applied.has(f))
  for (const f of fresh) {
    try {
      await c.query('begin')
      await c.query(readFileSync(`${dir}/${f}`, 'utf8'))
      await c.query(`insert into public.opc_migrations (name) values ($1)`, [f])
      await c.query('commit')
      log(`Applied ${f}`)
    } catch (e) {
      await c.query('rollback').catch(() => {})
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`)
    }
  }
  return { applied: fresh, skipped: files.length - fresh.length }
}
