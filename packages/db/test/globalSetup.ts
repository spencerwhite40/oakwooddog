import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    dbName: string
  }
}

const root = fileURLToPath(new URL('../../../', import.meta.url))
export const base = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 54322),
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD,
}

/** Fresh database per run: Supabase shim, then every migration in order. */
export default async function setup(project: TestProject) {
  const name = `opc_test_${process.pid}_${Date.now()}`
  const admin = new pg.Client({ ...base, database: 'postgres' })
  await admin.connect()
  await admin.query(`create database ${name}`)
  const db = new pg.Client({ ...base, database: name })
  await db.connect()
  await db.query(readFileSync(`${root}packages/db/test/supabase-shim.sql`, 'utf8'))
  const dir = `${root}supabase/migrations`
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.query(readFileSync(`${dir}/${f}`, 'utf8'))
    } catch (e) {
      throw new Error(`migration ${f} failed: ${(e as Error).message}`)
    }
  }
  await db.end()
  project.provide('dbName', name)
  return async () => {
    if (process.env.OPC_KEEP_DB) return
    // Per-file copies (apps/web test/setup.ts) are dropped after each file; sweep any a crash left.
    const left = await admin.query(`select datname from pg_database where datname like $1`, [`${name}_f%`])
    for (const r of left.rows) await admin.query(`drop database if exists ${r.datname} with (force)`)
    await admin.query(`drop database if exists ${name} with (force)`)
    await admin.end()
  }
}
