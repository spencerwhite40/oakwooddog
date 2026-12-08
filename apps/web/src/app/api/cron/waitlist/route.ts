import { cronResponse } from '@/lib/walkerCron'
import { checkWaitlist } from '@/server/waitlist'

export const dynamic = 'force-dynamic'

/** Every 5 minutes: tell owners when a time they are waiting for opens, and expire requests that are too close. */
async function handle(req: Request) {
  return cronResponse(req, 'waitlist', () => checkWaitlist())
}

export const GET = handle
export const POST = handle
