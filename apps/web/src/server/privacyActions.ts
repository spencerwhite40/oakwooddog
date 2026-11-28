'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireRole, signOut } from '@/lib/auth'
import { closeAccount, requestExport } from '@/lib/privacy'
import { clientIp, underLimit } from '@/lib/rateLimit'
import type { CloseState } from '@/lib/privacyForms'

/** O-20 / W-16 privacy actions and P-18 close account. Session, zod and a rate limit on each. */

const pathFor = (role: string) => (role === 'walker' ? '/walker/settings/privacy' : '/app/settings/privacy')

export async function requestExportAction(): Promise<void> {
  const s = await requireRole('owner', 'walker')
  if (!(await underLimit('privacy-export', s.userId, 5, 3600))) redirect(`${pathFor(s.role)}?msg=busy`)
  const r = await requestExport(s.userId)
  revalidatePath(pathFor(s.role))
  redirect(`${pathFor(s.role)}?msg=${r.ok ? (r.created ? 'export_requested' : 'export_open') : 'error'}`)
}

const closeShape = z.object({
  confirm: z.string().max(20),
  reason: z.string().trim().max(500).optional(),
})

export async function closeAccountAction(_prev: CloseState, fd: FormData): Promise<CloseState> {
  const s = await requireRole('owner', 'walker')
  const v = closeShape.safeParse({ confirm: fd.get('confirm') ?? '', reason: fd.get('reason') || undefined })
  if (!v.success) return { ok: false, field: 'form', message: 'Check the form and try again.' }
  if (!(await underLimit('privacy-close', s.userId, 5, 600)) || !(await underLimit('privacy-close-ip', await clientIp(), 20, 600))) {
    return { ok: false, field: 'form', message: 'That was a lot of tries. Wait a few minutes and try again.' }
  }
  const r = await closeAccount(s.userId, v.data.confirm, v.data.reason ?? null)
  if (!r.ok) {
    if (r.code === 'CONFIRM') return { ok: false, field: 'confirm', message: r.message }
    return { ok: false, field: 'form', message: r.message, blockers: r.blockers }
  }
  await signOut()
  redirect(`/account-deleted${r.refundedCents ? `?refund=${r.refundedCents}` : r.refundTask ? '?refund=manual' : ''}`)
}
