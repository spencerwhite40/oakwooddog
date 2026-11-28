'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { eraseOne } from '@/lib/privacy'
import { underLimit } from '@/lib/rateLimit'

/** D-12 buttons. Admin session, zod, a rate limit, and every change through an audited SQL function. */

const back = (msg: string) => `/admin/data-requests?msg=${msg}`
const id = z.string().uuid()

async function gate(): Promise<string> {
  const s = await requireAdmin()
  if (!(await underLimit('admin-data-requests', s.userId, 30, 60))) redirect(back('busy'))
  return s.userId
}

export async function processExportAction(fd: FormData): Promise<void> {
  const adminId = await gate()
  const v = z.object({ requestId: id, checked: z.literal('on') }).safeParse({ requestId: fd.get('requestId'), checked: fd.get('checked') })
  if (!v.success) redirect(back('check'))
  const r = await withUser(adminId, (c) => rpc(c, 'admin_process_export', [v.data.requestId]))
  revalidatePath('/admin/data-requests')
  redirect(back(r.ok ? 'processed' : r.code === 'ILLEGAL_TRANSITION' ? 'done_already' : 'error'))
}

export async function holdDeletionAction(fd: FormData): Promise<void> {
  const adminId = await gate()
  const v = z.object({ requestId: id, reason: z.string().trim().min(3).max(500) }).safeParse({ requestId: fd.get('requestId'), reason: fd.get('reason') })
  if (!v.success) redirect(back('reason'))
  const r = await withUser(adminId, (c) => rpc(c, 'admin_hold_deletion', [v.data.requestId, v.data.reason]))
  revalidatePath('/admin/data-requests')
  redirect(back(r.ok ? 'held' : 'error'))
}

export async function releaseHoldAction(fd: FormData): Promise<void> {
  const adminId = await gate()
  const v = id.safeParse(fd.get('requestId'))
  if (!v.success) redirect(back('bad'))
  const r = await withUser(adminId, (c) => rpc(c, 'admin_release_deletion_hold', [v.data]))
  revalidatePath('/admin/data-requests')
  redirect(back(r.ok ? 'released' : 'error'))
}

/** Erase now: only for a request whose waiting period has ended; the SQL step refuses anything earlier or held. */
export async function eraseNowAction(fd: FormData): Promise<void> {
  const adminId = await gate()
  const v = id.safeParse(fd.get('requestId'))
  if (!v.success) redirect(back('bad'))
  // The admin session is checked above; the erase itself is a trusted server step (service role).
  const visible = await withUser(adminId, async (c) => (await c.query(`select 1 from public.deletion_requests where id = $1`, [v.data])).rowCount === 1)
  if (!visible) redirect(back('bad'))
  const r = await eraseOne(v.data)
  revalidatePath('/admin/data-requests')
  redirect(back(r.ok ? 'erased' : r.code === 'HELD' ? 'is_held' : r.code === 'TOO_EARLY' ? 'too_early' : 'error'))
}
