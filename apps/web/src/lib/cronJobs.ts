import 'server-only'
import { runAlerts } from './alerts'
import { getConfig } from './config'
import { withService } from './db'
import { dispatchOutbox, queueLifecycleEmails } from './notify'
import { runPayouts } from './payouts'
import { runErasures } from './privacy'
import { runRetention } from './retention'
import { runAutoBookJob, runNoShowJob, runPayJob, runUnclaimedJob } from './walkerJobs'
import { fillWalkerStats } from './walkerMetrics'
import { runBilling } from '@/server/billing'
import { syncExternalCalendars } from '@/server/calendar'
import { runIncidentEscalation } from '@/server/incidents'
import { checkWaitlist } from '@/server/waitlist'
import { runWeatherSweep } from '@/server/weatherHolds'

/**
 * Every scheduled job, with the same schedule (UTC cron) as apps/web/vercel.json. Each /api/cron/<name> route
 * runs one; /api/cron/tick runs whichever are due, for hosts where one scheduler call is cheaper than many
 * (Render). A test keeps this list and vercel.json in step.
 */
export type CronJob = { name: string; schedule: string; words: string; run: (now: Date) => Promise<unknown> }

export const CRON_JOBS: readonly CronJob[] = [
  {
    name: 'notifications',
    schedule: '*/5 * * * *',
    words: 'Sends queued emails, texts and app alerts',
    run: async () => ({ queued: await queueLifecycleEmails(), dispatched: await dispatchOutbox({ limit: 100 }) }),
  },
  { name: 'incidents', schedule: '* * * * *', words: 'Escalates an emergency nobody has picked up', run: () => runIncidentEscalation() },
  { name: 'weather', schedule: '*/5 * * * *', words: 'Weather hold follow-ups', run: () => runWeatherSweep() },
  { name: 'autobook', schedule: '*/5 * * * *', words: 'Books recurring walks ahead', run: () => runAutoBookJob() },
  { name: 'unclaimed', schedule: '*/5 * * * *', words: 'Walks nobody has taken yet', run: () => runUnclaimedJob() },
  { name: 'waitlist', schedule: '*/5 * * * *', words: 'Tells owners when a time they wanted opens', run: () => checkWaitlist() },
  { name: 'no-shows', schedule: '*/5 * * * *', words: 'Walker no-shows', run: () => runNoShowJob() },
  { name: 'pay', schedule: '*/15 * * * *', words: 'Walk pay as a walk gets closer', run: async () => ({ pay: await runPayJob(), autobook: await runAutoBookJob() }) },
  { name: 'calendars', schedule: '*/15 * * * *', words: 'Reads connected calendars for busy times', run: () => syncExternalCalendars() },
  { name: 'billing', schedule: '0 * * * *', words: 'Sunday plan billing and payment retries', run: (now) => runBilling(now) },
  { name: 'payouts', schedule: '0 * * * *', words: 'The Monday payout batch you approve', run: async (now) => runPayouts(now, await getConfig()) },
  { name: 'alerts', schedule: '*/5 * * * *', words: 'Office alerts to your inbox', run: async (now) => runAlerts(now, await getConfig()) },
  { name: 'stats', schedule: '0 8 * * *', words: 'Nightly walk numbers', run: async (now) => fillWalkerStats(now, await getConfig()) },
  { name: 'retention', schedule: '30 8 * * *', words: 'Deletes old route points and chat', run: async (now) => runRetention(now) },
  { name: 'data-requests', schedule: '0 9 * * *', words: 'Account deletions that are due', run: async (now) => runErasures(now) },
]

export const cronJob = (name: string) => CRON_JOBS.find((j) => j.name === name)

function field(spec: string, value: number): boolean {
  if (spec === '*') return true
  if (spec.startsWith('*/')) return value % Number(spec.slice(2)) === 0
  return spec.split(',').some((p) => Number(p) === value)
}

/** True when a 5-field UTC cron schedule fires at this minute. Supports `*`, `*\/n` and comma lists. */
export function firesAt(schedule: string, t: Date): boolean {
  const [m, h, dom, mon, dow] = schedule.trim().split(/\s+/) as [string, string, string, string, string]
  return field(m, t.getUTCMinutes()) && field(h, t.getUTCHours()) && field(dom, t.getUTCDate()) && field(mon, t.getUTCMonth() + 1) && field(dow, t.getUTCDay())
}

/**
 * Jobs due in the `windowMinutes` minutes ending at `now` (inclusive of now's minute). A scheduler that calls
 * every 5 minutes passes 5 so a job set for minute 3 still runs at the tick after it.
 */
export function dueJobs(now: Date, windowMinutes = 1): CronJob[] {
  const minute = Math.floor(now.getTime() / 60_000) * 60_000
  const w = Math.max(1, Math.min(60, Math.floor(windowMinutes)))
  return CRON_JOBS.filter((j) => {
    for (let i = 0; i < w; i++) if (firesAt(j.schedule, new Date(minute - i * 60_000))) return true
    return false
  })
}

/** Runs a job and records its heartbeat in cron_runs. A heartbeat that fails to save never fails the job. */
export async function recordRun<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now()
  const save = async (ok: boolean, error: string | null) => {
    try {
      await withService((c) =>
        c.query(
          `insert into public.cron_runs as r (job, last_started_at, last_finished_at, last_ok, last_ok_at, last_error, last_ms, runs, failures)
           values ($1, to_timestamp($2 / 1000.0), now(), $3, case when $3 then now() end, $4, $5, 1, case when $3 then 0 else 1 end)
           on conflict (job) do update set last_started_at = excluded.last_started_at, last_finished_at = now(), last_ok = $3,
             last_ok_at = case when $3 then now() else r.last_ok_at end, last_error = $4, last_ms = $5,
             runs = r.runs + 1, failures = r.failures + case when $3 then 0 else 1 end`,
          [name, started, ok, error?.slice(0, 300) ?? null, Date.now() - started],
        ),
      )
    } catch (e) {
      console.error(`[cron:${name}] heartbeat not saved`, (e as Error).message)
    }
  }
  try {
    const result = await fn()
    await save(true, null)
    return result
  } catch (e) {
    await save(false, (e as Error).message)
    throw e
  }
}

export type CronRun = { job: string; lastStartedAt: Date | null; lastOk: boolean | null; lastOkAt: Date | null; lastError: string | null; runs: number; failures: number }

export async function cronRuns(): Promise<CronRun[]> {
  const { rows } = await withService((c) =>
    c.query(`select job, last_started_at, last_ok, last_ok_at, last_error, runs, failures from public.cron_runs order by job`),
  )
  return rows.map((r) => ({
    job: r.job,
    lastStartedAt: r.last_started_at,
    lastOk: r.last_ok,
    lastOkAt: r.last_ok_at,
    lastError: r.last_error,
    runs: r.runs,
    failures: r.failures,
  }))
}
