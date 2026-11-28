'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { payOne } from '@/lib/payouts'
import { underLimit } from '@/lib/rateLimit'

/**
 * D-09 buttons. Each checks the admin session, validates with zod and changes state only through the audited
 * SQL functions. After approval or a retry the payouts go out at once through the same routine the hourly job
 * uses, so the admin sees the result on the page.
 */

const monday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const back = (period: string, msg: string) => `/admin/payouts?period=${period}&msg=${msg}`

async function sendApproved(adminId: string, period: string): Promise<void> {
  const ids = await withUser(adminId, async (c) =>
    (
      await c.query(
        `select id from public.payouts where period_start = $1 and approved_at is not null and net_cents > 0 and status::text in ('pending', 'held') order by created_at`,
        [period],
      )
    ).rows.map((r) => r.id as string),
  )
  for (const id of ids) await payOne(id)
}

export async function approveBatchAction(fd: FormData): Promise<void> {
  const s = await requireAdmin()
  const v = monday.safeParse(fd.get('period'))
  if (!v.success) redirect('/admin/payouts?msg=bad')
  if (!(await underLimit('admin-payouts', s.userId, 20, 60))) redirect(back(v.data, 'busy'))
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_approve_payouts', [v.data]))
  if (!r.ok) redirect(back(v.data, r.code === 'ILLEGAL_TRANSITION' ? 'nothing' : 'error'))
  await sendApproved(s.userId, v.data)
  revalidatePath('/admin/payouts')
  redirect(back(v.data, 'approved'))
}

const one = z.object({ period: monday, payoutId: z.string().uuid() })

export async function retryPayoutAction(fd: FormData): Promise<void> {
  const s = await requireAdmin()
  const v = one.safeParse({ period: fd.get('period'), payoutId: fd.get('payoutId') })
  if (!v.success) redirect('/admin/payouts?msg=bad')
  if (!(await underLimit('admin-payouts', s.userId, 20, 60))) redirect(back(v.data.period, 'busy'))
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_retry_payout', [v.data.payoutId]))
  if (!r.ok) redirect(back(v.data.period, 'error'))
  const out = await payOne(v.data.payoutId)
  revalidatePath('/admin/payouts')
  redirect(back(v.data.period, out === 'paid' || out === 'already_paid' ? 'retried' : out))
}

const markPaid = one.extend({ reason: z.string().trim().min(3).max(500) })

export async function markPaidAction(fd: FormData): Promise<void> {
  const s = await requireAdmin()
  const v = markPaid.safeParse({ period: fd.get('period'), payoutId: fd.get('payoutId'), reason: fd.get('reason') })
  if (!v.success) {
    const p = monday.safeParse(fd.get('period'))
    redirect(p.success ? back(p.data, 'reason') : '/admin/payouts?msg=reason')
  }
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_mark_payout_paid', [v.data.payoutId, v.data.reason]))
  if (!r.ok) redirect(back(v.data.period, r.code === 'REASON_REQUIRED' ? 'reason' : 'error'))
  revalidatePath('/admin/payouts')
  redirect(back(v.data.period, 'marked'))
}
