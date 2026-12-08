import pg from 'pg'
import { seedAdmin } from '../src/seedAdmin'

// Usage: DATABASE_URL=... ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_FIRST_NAME=... ADMIN_LAST_NAME=... pnpm --filter @opc/db seed:admin
// By default the admin is also the only walker (solo launch) and every new walk is assigned to them.
// Set ADMIN_WALKS=0 for an office-only admin.
// With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set, the account is made through Supabase Auth with the
// password (production and staging). Without them it goes straight into auth.users (local database only).
const env = process.env
for (const k of ['DATABASE_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'] as const) {
  if (!env[k]) {
    console.error(`Set ${k} first.`)
    process.exit(1)
  }
}
const viaAuth = env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
if (!viaAuth && env.APP_ENV === 'production') {
  console.error('In production, set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY so the admin gets a real password.')
  process.exit(1)
}
const client = new pg.Client({ connectionString: env.DATABASE_URL })
await client.connect()
try {
  await client.query('begin')
  const r = await seedAdmin(
    client,
    env.ADMIN_EMAIL!,
    env.ADMIN_PASSWORD!,
    viaAuth
      ? async ({ email, password }) => {
          const res = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users`, {
            method: 'POST',
            headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' },
            body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { first_name: 'Admin' } }),
          })
          if (!res.ok) throw new Error(`Creating the admin failed: ${res.status}`)
          return ((await res.json()) as { id: string }).id
        }
      : undefined,
    { firstName: env.ADMIN_FIRST_NAME, lastName: env.ADMIN_LAST_NAME, walks: env.ADMIN_WALKS !== '0', home: env.ADMIN_HOME_LAT && env.ADMIN_HOME_LNG ? { lat: Number(env.ADMIN_HOME_LAT), lng: Number(env.ADMIN_HOME_LNG) } : undefined },
  )
  await client.query('commit')
  console.log(r.created ? 'Admin created.' : 'Existing account promoted to admin.')
  if (r.walks) console.log('Solo mode on: this admin is the walker, and every new walk is assigned to them.')
  if (r.walks && !env.ADMIN_FIRST_NAME) console.warn('Set ADMIN_FIRST_NAME: clients see it as their walker\'s name.')
} catch (e) {
  await client.query('rollback')
  console.error((e as Error).message)
  process.exit(1)
} finally {
  await client.end()
}
