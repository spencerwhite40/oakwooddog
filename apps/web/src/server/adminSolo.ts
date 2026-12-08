'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { makeAdminWalker } from '@opc/db'
import { requireAdmin } from '@/lib/auth'
import { withService } from '@/lib/db'
import { claimShiftAs } from '@/lib/walkerShift'

/**
 * Dashboard fix for "customers cannot book anything": make the signed-in admin the walker. Fills only what is
 * missing (walker profile, working hours of 6:00 AM to 10:00 PM every day, a home in the middle of Oakwood),
 * so hours or a home already set are kept. Then sends the admin to their hours to adjust them.
 */
export async function setMeUpAsWalkerAction(): Promise<void> {
  const s = await requireAdmin()
  await withService(async (c) => {
    await makeAdminWalker(c, s.userId)
    await c.query(
      `insert into public.audit_log (actor_id, action, entity, entity_id, reason) values ($1::uuid, 'solo_setup', 'profile', $1::text, 'Dashboard: set me up as the walker')`,
      [s.userId],
    )
  })
  revalidatePath('/admin')
  redirect('/walker/availability?setup=1')
}

const SCHEDULE_BACK = /^\/admin\/schedule(\?[\w=&%.:-]*)?$/

/**
 * Solo: an open walk that did not land on the owner's list (it overlapped another walk, or it was released).
 * Claims it for the signed-in admin through the same claim_shift function walkers use, so overlaps and dog
 * limits are still checked. Comes back to the schedule with the walk open and a note saying what happened.
 */
export async function takeWalkAction(fd: FormData): Promise<void> {
  const s = await requireAdmin()
  const id = String(fd.get('shiftId') ?? '')
  const backRaw = String(fd.get('back') ?? '/admin/schedule')
  const back = SCHEDULE_BACK.test(backRaw) ? backRaw : '/admin/schedule'
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect(back)
  const r = await claimShiftAs(s.userId, id)
  revalidatePath('/admin', 'layout')
  revalidatePath('/walker', 'layout')
  const q = new URLSearchParams(back.split('?')[1] ?? '')
  q.set('shift', id)
  q.set('took', r.ok ? 'ok' : r.message.slice(0, 160))
  redirect(`/admin/schedule?${q.toString()}#walk`)
}
