import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { migrate } from '../src/migrate'

// Usage: DATABASE_URL=<Supabase connection string> pnpm --filter @opc/db migrate
// Applies the migrations that have not run yet to a real Supabase database (production or staging).
// Safe to run on every start: with nothing new it only checks. Never adds demo data.
const url = process.env.DATABASE_URL
if (!url) {
  console.error('[migrate] Set DATABASE_URL to the Supabase connection string first.')
  process.exit(1)
}
const dir = fileURLToPath(new URL('../../../supabase/migrations', import.meta.url))
const c = new pg.Client({ connectionString: url })
try {
  await c.connect()
  const r = await migrate(c, dir, (m) => console.log(`[migrate] ${m}`))
  console.log(r.applied.length ? `[migrate] Done: ${r.applied.length} applied.` : '[migrate] Database already up to date.')
} catch (e) {
  console.error(`[migrate] ${(e as Error).message}`)
  process.exitCode = 1
} finally {
  await c.end().catch(() => {})
}
