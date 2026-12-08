// One scheduled job that runs every 5 minutes and calls each app job when it is due, by the same
// schedule as apps/web/vercel.json. Used where each extra cron service costs money (Render).
// Needs SITE_URL (the web app) and CRON_SECRET (the same value the web app has).
import { readFileSync } from 'node:fs'

const site = (process.env.SITE_URL ?? '').replace(/\/$/, '')
const secret = process.env.CRON_SECRET
if (!site || !secret) {
  console.error('[cron-tick] Set SITE_URL and CRON_SECRET.')
  process.exit(1)
}

const { crons } = JSON.parse(readFileSync(new URL('../apps/web/vercel.json', import.meta.url), 'utf8'))
const now = new Date()
// Round down to this 5-minute tick, in UTC like the schedules.
const tick = new Date(Math.floor(now.getTime() / 300_000) * 300_000)

function field(spec, value) {
  if (spec === '*') return true
  if (spec.startsWith('*/')) return value % Number(spec.slice(2)) === 0
  return spec.split(',').some((p) => Number(p) === value)
}
/** Due if the schedule fires at any minute inside this 5-minute tick. */
function due(schedule) {
  const [m, h, dom, mon, dow] = schedule.split(/\s+/)
  for (let i = 0; i < 5; i++) {
    const t = new Date(tick.getTime() + i * 60_000)
    if (field(m, t.getUTCMinutes()) && field(h, t.getUTCHours()) && field(dom, t.getUTCDate()) && field(mon, t.getUTCMonth() + 1) && field(dow, t.getUTCDay())) return true
  }
  return false
}

const jobs = crons.filter((c) => due(c.schedule))
let failed = 0
// One at a time: the first call also wakes a sleeping free instance.
for (const j of jobs) {
  const started = Date.now()
  try {
    const res = await fetch(`${site}${j.path}`, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(120_000) })
    const body = await res.text()
    console.log(`[cron-tick] ${j.path} ${res.status} ${Date.now() - started}ms ${body.slice(0, 200)}`)
    if (!res.ok) failed++
  } catch (e) {
    failed++
    console.error(`[cron-tick] ${j.path} failed: ${e.message}`)
  }
}
console.log(`[cron-tick] ${jobs.length} jobs, ${failed} failed`)
process.exit(failed ? 1 : 0)
