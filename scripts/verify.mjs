#!/usr/bin/env node
// Local stand-in for CI (no GitHub Actions on this repo). Runs everything a merge should pass.
// Database tests need Postgres 16 on PGHOST:PGPORT (default 127.0.0.1:54322); see docs/runbook.md.
import { spawnSync } from 'node:child_process'
import net from 'node:net'

const run = (label, cmd, args) => {
  console.log(`\n▶ ${label}`)
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) {
    console.error(`\n✗ ${label} failed`)
    process.exit(r.status ?? 1)
  }
}

const pgUp = await new Promise((resolve) => {
  const s = net.connect(Number(process.env.PGPORT ?? 54322), process.env.PGHOST ?? '127.0.0.1')
  s.once('connect', () => (s.end(), resolve(true)))
  s.once('error', () => resolve(false))
})

run('Typecheck', 'pnpm', ['-r', '--if-present', 'typecheck'])
run('Design rules (no raw colors in app code)', 'node', ['scripts/check-raw-values.mjs'])
run('Unit tests', 'pnpm', ['-r', '--if-present', '--filter', '!@opc/db', 'test'])
if (pgUp) run('Database tests', 'pnpm', ['--filter', '@opc/db', 'test'])
else if (process.env.REQUIRE_DB) {
  console.error('✗ Postgres is not running and REQUIRE_DB is set')
  process.exit(1)
} else console.log('\n⚠ Skipped database tests: Postgres is not running on the test port')
console.log('\n✓ verify passed')
