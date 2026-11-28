import { cronResponse } from '@/lib/walkerCron'
import { runAutoBookJob, runPayJob } from '@/lib/walkerJobs'

export const dynamic = 'force-dynamic'

/** WP-3.3, every 15 minutes: recompute posted pay for open shifts, then run auto-book matching (E4, E5). */
async function handle(req: Request) {
  return cronResponse(req, 'pay', async () => {
    const pay = await runPayJob()
    const autobook = await runAutoBookJob()
    return { pay, autobook }
  })
}

export const GET = handle
export const POST = handle
