import pg from 'pg'
import { keyringFromEnv } from '@opc/core/crypto'
import { seed } from '../src/seed'

// Usage: DATABASE_URL=... pnpm --filter @opc/db seed
// With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set, users are made through Supabase Auth (staging).
// Without them, users go straight into auth.users, which only works on the local database.
const env = process.env
if (env.APP_ENV === 'production') {
  console.error('Refusing to seed: APP_ENV is production.')
  process.exit(1)
}
if (!env.DATABASE_URL) {
  console.error('Set DATABASE_URL first.')
  process.exit(1)
}

const viaAuth = env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
const client = new pg.Client({ connectionString: env.DATABASE_URL })
await client.connect()
try {
  await client.query('begin')
  const counts = await seed(client, {
    keyring: env.ACCESS_KEY ? keyringFromEnv(env) : undefined,
    createAuthUser: viaAuth
      ? async (u) => {
          const res = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users`, {
            method: 'POST',
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY!,
              authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ id: u.id, email: u.email, email_confirm: true, user_metadata: u.meta }),
          })
          if (!res.ok && res.status !== 422) throw new Error(`auth user ${u.email}: ${res.status} ${await res.text()}`)
        }
      : undefined,
  })
  await client.query('commit')
  console.log(`Seeded ${counts.users} users, ${counts.dogs} dogs, ${counts.shifts} shifts.`)
} catch (e) {
  await client.query('rollback')
  throw e
} finally {
  await client.end()
}
