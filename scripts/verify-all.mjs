#!/usr/bin/env node
// `pnpm verify:all`: everything `pnpm verify` runs, then the acceptance scenarios (apps/web/test/acceptance),
// then one table: the 15 acceptance items of plan section L, the six extra scenarios and the S-06 load run,
// each PASS, FAIL, NEEDS STAGING or NEEDS DEVICE. Exits non-zero on any FAIL. Needs Postgres 16 on
// PGHOST:PGPORT (default 127.0.0.1:54322), as `pnpm verify` does. No keys and no outside service are used.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const shell = process.platform === 'win32'
const out = mkdtempSync(join(tmpdir(), 'opc-verify-all-'))
const jsonFile = join(out, 'acceptance.json')
const notesFile = join(out, 'notes.jsonl')

console.log('\n▶ pnpm verify')
const verify = spawnSync('node', ['scripts/verify.mjs'], { stdio: 'inherit', shell })
const verifyOk = verify.status === 0
if (!verifyOk) console.error('\n✗ pnpm verify failed; running the acceptance scenarios anyway so the table is complete')

console.log('\n▶ Acceptance scenarios (apps/web/test/acceptance)')
spawnSync('pnpm', ['--filter', '@opc/web', 'exec', 'vitest', 'run', 'test/acceptance', '--reporter=default', '--reporter=json', `--outputFile.json=${jsonFile}`], {
  stdio: 'inherit',
  shell,
  env: { ...process.env, OPC_ACCEPTANCE_NOTES: notesFile },
})

// file name (without .test.ts) -> { status, failed: [test names] }
const files = new Map()
if (existsSync(jsonFile)) {
  const report = JSON.parse(readFileSync(jsonFile, 'utf8'))
  for (const f of report.testResults ?? []) {
    const name = basename(f.name).replace(/\.test\.tsx?$/, '')
    const tests = f.assertionResults ?? []
    const failed = tests.filter((t) => t.status !== 'passed' && t.status !== 'skipped' && t.status !== 'pending').map((t) => t.title)
    const ok = f.status === 'passed' && failed.length === 0 && tests.length > 0
    files.set(name, { ok, tests: tests.length, failed: ok ? [] : failed.length ? failed : [f.message || 'the file did not run'] })
  }
}
const byFile = (file) => {
  const f = files.get(file)
  if (!f) return { status: 'FAIL', note: `${file}.test.ts did not run` }
  return f.ok ? { status: 'PASS', note: `${f.tests} test${f.tests === 1 ? '' : 's'}` } : { status: 'FAIL', note: f.failed.join('; ').slice(0, 160) }
}

const rows = [
  ['L1', 'Owner journey: sign up, intake, book a walk and a plan', 'l01-owner-journey'],
  ['L1', 'Email verification link delivered by the real provider', null, 'NEEDS STAGING', 'needs a live mail account'],
  ['L2', 'Walker onboarding: interest to first claim', 'l02-walker-onboarding'],
  ['L3', 'Board with no address; 21-way claim race', 'l03-board-claim'],
  ['L4', 'Pay ramp on a controllable clock', 'l04-pay-ramp'],
  ['L5', 'Walk on the device path: arrive, start, halfway, drop-off', 'l05-walk'],
  ['L6', 'Completion: summary, pay line, chat close, rating, no tips', 'l06-completion'],
  ['L7', 'Penalties: release matrix, strikes, no-show sweep', 'l07-penalties'],
  ['L8', 'Auto-book and offers; no force-assign', 'l08-autobook-offers'],
  ['L9', 'Sunday billing, retries, cancel tiers', 'l09-billing'],
  ['L10', 'Monday payout, reconciled to the cent, once', 'l10-payout'],
  ['L11', 'Margin: take per walker-hour, $5 floor', 'l11-margin'],
  ['L12', 'Security: RLS, access window, anon refused on every function', 'l12-security'],
  ['L13', 'Privacy: nothing before arrival, retention on schedule', 'l13-privacy'],
  ['L14', 'Real phone: background location, push, camera', null, 'NEEDS DEVICE', 'run on a real phone (TestFlight or a dev build)'],
  ['L15', 'Quality gates: typecheck, lint, all suites, no secrets', 'l15-quality-gates'],
  ['L15', 'Lighthouse scores', null, 'NEEDS STAGING', 'needs a deployed site'],
  ['X1', 'Credits: no-show and unclaimed credit, refund to card, next bill', 'x1-credits'],
  ['X2', 'Cancellation tiers, owner no-show, reschedules (Z-18)', 'x2-cancellation-tiers'],
  ['X3', 'Unclaimed walk: 6 h alert, 3 h notice, 60 min cancel', 'x3-unclaimed'],
  ['X4', 'Weather hold: cancel, credit, sweep, refund once', 'x4-weather-hold'],
  ['X5', 'Incident: alert under 5 s, escalation, resolution lock', 'x5-incident'],
  ['X6', 'Support, training gate, export, close and erase, demo', 'x6-support-training-accounts-demo'],
  ['S-06', 'Load: 200 board reads, 20 claims at once, 50 walks posting', 'load'],
].map(([id, what, file, fixed, why]) => {
  if (!file) return { id, what, status: fixed, note: why }
  const r = byFile(file)
  // L15 also needs `pnpm verify` itself (typecheck, design rules, every suite) to pass.
  if (id === 'L15' && !verifyOk) return { id, what, status: 'FAIL', note: 'pnpm verify failed' }
  return { id, what, ...r }
})

const w = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n))
console.log('\n\nAcceptance (plan section L, extra scenarios, S-06)\n')
console.log(`${w('Item', 6)} ${w('What', 62)} ${w('Result', 14)} Notes`)
console.log(`${'-'.repeat(6)} ${'-'.repeat(62)} ${'-'.repeat(14)} ${'-'.repeat(30)}`)
for (const r of rows) console.log(`${w(r.id, 6)} ${w(r.what, 62)} ${w(r.status, 14)} ${r.note ?? ''}`)
console.log(`\npnpm verify: ${verifyOk ? 'PASS' : 'FAIL'}`)

if (existsSync(notesFile)) {
  console.log('\nFigures reported by the scenarios (for information; they never fail the run)')
  for (const line of readFileSync(notesFile, 'utf8').split('\n').filter(Boolean)) {
    const { tag, ...data } = JSON.parse(line)
    console.log(`  ${tag}: ${JSON.stringify(data)}`)
  }
}

const failed = !verifyOk || rows.some((r) => r.status === 'FAIL')
console.log(failed ? '\n✗ verify:all failed' : '\n✓ verify:all passed (items marked NEEDS STAGING or NEEDS DEVICE are checked outside this run)')
process.exit(failed ? 1 : 0)
