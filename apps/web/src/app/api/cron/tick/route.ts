import { dueJobs, recordRun } from '@/lib/cronJobs'
import { cronAuthorized } from '@/lib/walkerCron'

/**
 * One scheduler call that runs every job due now, by the schedules in src/lib/cronJobs.ts (the same as
 * vercel.json). For Render, or any free pinger: call it every minute, or every 5 minutes with `?window=5` so
 * jobs set for the minutes in between still run. Needs `Authorization: Bearer <CRON_SECRET>`.
 *
 * Jobs run one after another; one that fails is reported and the rest still run. Notifications go last so
 * messages the other jobs queued go out on the same tick.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

async function handle(req: Request): Promise<Response> {
  if (!cronAuthorized(req)) return Response.json({ ok: false, code: 'UNAUTHENTICATED' }, { status: 401 })
  const url = new URL(req.url)
  const window = Number(url.searchParams.get('window') ?? '1')
  const now = new Date()
  const due = dueJobs(now, Number.isFinite(window) ? window : 1).sort(
    (a, b) => Number(a.name === 'notifications') - Number(b.name === 'notifications'),
  )
  const jobs: { job: string; ok: boolean; ms: number; result?: unknown }[] = []
  for (const j of due) {
    const started = Date.now()
    try {
      const result = await recordRun(j.name, () => j.run(now))
      jobs.push({ job: j.name, ok: true, ms: Date.now() - started, result })
    } catch (e) {
      console.error(`[cron:${j.name}] failed`, (e as Error).message)
      jobs.push({ job: j.name, ok: false, ms: Date.now() - started })
    }
  }
  const failed = jobs.filter((j) => !j.ok).length
  return Response.json({ ok: failed === 0, at: now.toISOString(), ran: jobs.length, failed, jobs }, { status: failed ? 500 : 200 })
}

export const GET = handle
export const POST = handle
