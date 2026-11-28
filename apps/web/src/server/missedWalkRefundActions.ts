'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { refundMissedWalkCredit } from './missedWalkRefund'

/** O-13 Credit: move a missed walk's credit back to the card (E9 step 4). */
export async function refundMissedWalkAction(fd: FormData): Promise<void> {
  const s = await requireRole('owner')
  if (!(await underLimit('missed_refund', s.userId, 10, 3600))) redirect('/app/credit?refund=limited')
  const r = await refundMissedWalkCredit(s, { shiftId: String(fd.get('shiftId') ?? '') })
  revalidatePath('/app/credit')
  revalidatePath('/app/billing')
  redirect(r.ok ? '/app/credit?refund=done' : '/app/credit?refund=failed')
}
