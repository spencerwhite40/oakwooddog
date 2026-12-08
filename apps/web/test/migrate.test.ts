import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

// The production migrator (pnpm --filter @opc/db migrate, and the Render start command with APP_ENV=production):
// applies only new migrations to a Supabase database, never touches the test copy, never seeds.
const { migrate, migrationFiles } = await import('../../../packages/db/src/migrate')

const root = fileURLToPath(new URL('../../../', import.meta.url))
const dir = `${root}supabase/migrations`
const base = { host: process.env.PGHOST ?? '127.0.0.1', port: Number(process.env.PGPORT ?? 54322), user: process.env.PGUSER ?? 'postgres', password: process.env.PGPASSWORD }
const made: string[] = []

async function freshDb(withSupabase: boolean): Promise<pg.Client> {
  const name = `opc_mig_${randomBytes(4).toString('hex')}`
  const admin = new pg.Client({ ...base, database: 'postgres' })
  await admin.connect()
  await admin.query(`create database ${name}`)
  await admin.end()
  made.push(name)
  const c = new pg.Client({ ...base, database: name })
  await c.connect()
  if (withSupabase) await c.query(readFileSync(`${root}packages/db/test/supabase-shim.sql`, 'utf8'))
  return c
}

afterAll(async () => {
  const admin = new pg.Client({ ...base, database: 'postgres' })
  await admin.connect()
  for (const n of made) await admin.query(`drop database if exists ${n} with (force)`).catch(() => {})
  await admin.end()
})

describe('production migrator', () => {
  it('applies every migration once to a Supabase database and adds no demo data', async () => {
    const c = await freshDb(true)
    try {
      const first = await migrate(c, dir)
      expect(first.applied).toEqual(migrationFiles(dir))
      expect((await c.query(`select count(*)::int n from public.opc_migrations`)).rows[0].n).toBe(first.applied.length)
      expect((await c.query(`select count(*)::int n from public.profiles`)).rows[0].n).toBe(0)
      expect((await c.query(`select to_regclass('public.cron_runs') is not null as ok`)).rows[0].ok).toBe(true)
      const again = await migrate(c, dir)
      expect(again).toEqual({ applied: [], skipped: first.applied.length })
    } finally {
      await c.end()
    }
  }, 120_000)

  it('refuses a database that is not Supabase, and the test copy', async () => {
    const plain = await freshDb(false)
    try {
      await expect(migrate(plain, dir)).rejects.toThrow(/not a Supabase project/)
    } finally {
      await plain.end()
    }
    const copy = await freshDb(true)
    try {
      await copy.query(`create table public.opc_test_bootstrap (done_at timestamptz)`)
      await expect(migrate(copy, dir)).rejects.toThrow(/test copy/)
    } finally {
      await copy.end()
    }
  })
})
