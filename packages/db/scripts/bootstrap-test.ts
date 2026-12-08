import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { keyringFromEnv } from '@opc/core/crypto'
import { migrate } from '../src/migrate'
import { seed } from '../src/seed'
import { seedAdmin } from '../src/seedAdmin'

// Builds a password-gated TEST copy on a plain hosted Postgres (Render), on the web service's first start:
// the Supabase stand-in, every migration, demo data, and the walking admin. Later starts see the marker
// table and do nothing. Never builds a test copy for production: with APP_ENV=production it runs the
// production migrator instead (scripts/migrate.ts: new migrations only, no demo data, Supabase only), so the
// same Render start command works before and after launch.
//
// A hosted Postgres user is not a superuser, so it cannot make a role that bypasses row-level security.
// Instead service_role owns every table and the security-definer functions afterwards: a table's owner
// is not held to its policies, which gives service_role (and the definer functions) the same reach they
// have on Supabase.
const env = process.env
if (!env.DATABASE_URL) {
  console.error('[bootstrap] Set DATABASE_URL first.')
  process.exit(1)
}

const root = fileURLToPath(new URL('../../../', import.meta.url))
// A real Supabase database (its auth.users has password columns the local stand-in lacks) never gets the test
// copy or demo data, whatever APP_ENV says: it only gets new migrations.
const probe = new pg.Client({ connectionString: env.DATABASE_URL })
await probe.connect()
const realSupabase = (
  await probe.query(`select exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') as yes`)
).rows[0].yes as boolean
await probe.end()
if (env.APP_ENV === 'production' || realSupabase) {
  console.log(
    env.APP_ENV === 'production'
      ? '[bootstrap] APP_ENV is production: applying new migrations only (no test copy, no demo data).'
      : '[bootstrap] DATABASE_URL is a Supabase database: applying new migrations only (no test copy, no demo data).',
  )
  const pc = new pg.Client({ connectionString: env.DATABASE_URL })
  try {
    await pc.connect()
    const r = await migrate(pc, `${root}supabase/migrations`, (m) => console.log(`[migrate] ${m}`))
    console.log(r.applied.length ? `[migrate] Done: ${r.applied.length} applied.` : '[migrate] Database already up to date.')
    await pc.end()
    process.exit(0)
  } catch (e) {
    console.error(`[migrate] ${(e as Error).message}`)
    await pc.end().catch(() => {})
    process.exit(1)
  }
}
const c = new pg.Client({ connectionString: env.DATABASE_URL })
await c.connect()

const dir = `${root}supabase/migrations`
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const superuser = (await c.query(`select rolsuper from pg_roles where rolname = current_user`)).rows[0].rolsuper as boolean

/**
 * service_role owns every table and function, so it is not held to row-level security (see above), and later
 * migrations (run as service_role) can replace any function, trigger guards included.
 */
async function handToServiceRole() {
  if (superuser) return
  await c.query(`grant create on schema public, auth, storage to service_role`)
  await c.query(`
    do $$
    declare r record;
    begin
      for r in select n.nspname, c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname in ('public', 'auth', 'storage') and c.relkind in ('r', 'p', 'v', 'm') loop
        execute format('alter %s %I.%I owner to service_role',
          case r.relkind when 'v' then 'view' when 'm' then 'materialized view' else 'table' end, r.nspname, r.relname);
      end loop;
      for r in select p.oid::regprocedure as sig, p.prokind from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname in ('public', 'auth', 'storage') and pg_get_userbyid(p.proowner) = current_user
                 and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
        execute format('alter %s %s owner to service_role', case r.prokind when 'p' then 'procedure' else 'function' end, r.sig);
      end loop;
    end $$`)
}

const done = (await c.query(`select to_regclass('public.opc_test_bootstrap') is not null as d`)).rows[0].d as boolean
if (done) {
  // Already built: apply only the migrations added since. A copy built before this list existed had 0001-0026.
  try {
    await c.query('begin')
    await c.query(`create table if not exists public.opc_migrations (name text primary key, applied_at timestamptz not null default now())`)
    const known = (await c.query(`select count(*)::int n from public.opc_migrations`)).rows[0].n as number
    if (known === 0) await c.query(`insert into public.opc_migrations (name) select unnest($1::text[])`, [files.filter((f) => f < '0027')])
    const applied = new Set((await c.query(`select name from public.opc_migrations`)).rows.map((r) => r.name as string))
    const fresh = files.filter((f) => !applied.has(f))
    // Without superuser, run as service_role: it owns every table after the hand-off, and the guards on
    // server-set fields (walker homes, approvals) let only it change them, as on Supabase.
    if (!superuser && fresh.length) {
      // Copies built before every function was handed over still have guards owned by the connecting user.
      await handToServiceRole()
      await c.query(`set local role service_role`)
    }
    for (const f of fresh) {
      try {
        await c.query(readFileSync(`${dir}/${f}`, 'utf8'))
      } catch (e) {
        throw new Error(`migration ${f} failed: ${(e as Error).message}`)
      }
      await c.query(`insert into public.opc_migrations (name) values ($1)`, [f])
    }
    if (fresh.length) {
      await c.query(`reset role`)
      await handToServiceRole()
    }
    // A test copy behaves like the real solo launch: the demo walkers stay in the data (their past walks,
    // payouts) but are paused, so only the walking admin's hours and drive times decide what is bookable.
    await c.query(`update public.walker_profiles w set paused = true from public.profiles p
                    where p.id = w.user_id and p.role = 'walker' and p.email like '%@seed.oakwoodpetcare.test' and not w.paused`)
    await c.query('commit')
    console.log(fresh.length ? `[bootstrap] Applied ${fresh.join(', ')}.` : '[bootstrap] Database already up to date.')
  } catch (e) {
    await c.query('rollback').catch(() => {})
    console.error('[bootstrap] Failed:', (e as Error).message)
    process.exitCode = 1
  } finally {
    await c.end()
  }
  process.exit(process.exitCode ?? 0)
}

let shim = readFileSync(`${root}packages/db/test/supabase-shim.sql`, 'utf8')
if (!superuser) shim = shim.replace('create role service_role nologin noinherit bypassrls', 'create role service_role nologin noinherit')

try {
  await c.query('begin')
  await c.query(shim)
  // The connecting user switches into these roles for every request.
  await c.query(`grant anon, authenticated, service_role to current_user`)
  for (const f of files) {
    try {
      await c.query(readFileSync(`${dir}/${f}`, 'utf8'))
    } catch (e) {
      throw new Error(`migration ${f} failed: ${(e as Error).message}`)
    }
  }
  await c.query(`create table public.opc_migrations (name text primary key, applied_at timestamptz not null default now())`)
  await c.query(`insert into public.opc_migrations (name) select unnest($1::text[])`, [files])
  await handToServiceRole()
  // Demo data goes in as the service role, as the server's own writes do; the guards on profiles and
  // households let only the service role set server-owned fields.
  await c.query(`set local role service_role`)
  const keyring = env.ACCESS_KEY ? keyringFromEnv(env) : undefined
  const counts = await seed(c, { keyring })
  console.log('[bootstrap] Demo data:', JSON.stringify(counts))
  const email = env.ADMIN_EMAIL ?? 'admin@seed.oakwoodpetcare.test'
  await seedAdmin(c, email, env.ADMIN_PASSWORD ?? 'test-copy-only-password', undefined, {
    firstName: env.ADMIN_FIRST_NAME,
    lastName: env.ADMIN_LAST_NAME,
    walks: true,
    home: env.ADMIN_HOME_LAT && env.ADMIN_HOME_LNG ? { lat: Number(env.ADMIN_HOME_LAT), lng: Number(env.ADMIN_HOME_LNG) } : undefined,
  })
  // A test copy behaves like the real solo launch: the demo walkers stay in the data (their past walks,
    // payouts) but are paused, so only the walking admin's hours and drive times decide what is bookable.
    await c.query(`update public.walker_profiles w set paused = true from public.profiles p
                    where p.id = w.user_id and p.role = 'walker' and p.email like '%@seed.oakwoodpetcare.test' and not w.paused`)
  await c.query(`create table public.opc_test_bootstrap (done_at timestamptz not null default now())`)
  await c.query(`insert into public.opc_test_bootstrap default values`)
  await c.query('commit')
  console.log(`[bootstrap] Done. Sign in as ${email} (any password: DEV_AUTH test copy). Solo mode is on.`)
} catch (e) {
  await c.query('rollback').catch(() => {})
  console.error('[bootstrap] Failed:', (e as Error).message)
  process.exitCode = 1
} finally {
  await c.end()
}
