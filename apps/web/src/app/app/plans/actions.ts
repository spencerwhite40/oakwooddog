'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { cancelPlan, pausePlan, previewPlanCancel, previewPlanPause } from '@/server/plans'

/** P-07 server actions. Dates go back to the browser as strings. */

export type PauseView = { pauseFrom: string; resumeOn: string; nextChargeOn: string; minEndOn: string; minEndMoved: boolean }
export type CancelView = { endsOn: string; heldByMinimum: boolean; inMinimumTerm: boolean; remainingBilledVisits: number; lastVisitOn: string | null }
export type PlanAnswer<T> = { ok: true; data: T } | { ok: false; message: string }

const pauseInput = z.object({ planId: z.string().uuid(), weeks: z.coerce.number().int().min(1).max(4) })
const planInput = z.object({ planId: z.string().uuid() })
const dayBefore = (d: Date) => new Date(d.getTime() - 1).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

function refresh() {
  revalidatePath('/app/plans')
  revalidatePath('/app/billing')
  revalidatePath('/app')
}

export async function pausePreviewAction(raw: unknown): Promise<PlanAnswer<PauseView>> {
  const s = await requireRole('owner')
  const p = pauseInput.safeParse(raw)
  if (!p.success) return { ok: false, message: 'Pause for 1 to 4 weeks.' }
  const r = await previewPlanPause(s, p.data)
  if (!r.ok) return { ok: false, message: r.message }
  return { ok: true, data: { pauseFrom: r.data.pauseFrom, resumeOn: r.data.resumeOn, nextChargeOn: r.data.nextChargeOn, minEndOn: dayBefore(r.data.minEndAt), minEndMoved: r.data.minEndMoved } }
}

export async function pauseAction(raw: unknown): Promise<PlanAnswer<PauseView>> {
  const s = await requireRole('owner')
  const p = pauseInput.safeParse(raw)
  if (!p.success) return { ok: false, message: 'Pause for 1 to 4 weeks.' }
  if (!(await underLimit('plan_change', s.userId, 20, 3600))) return { ok: false, message: 'Too many tries. Wait a few minutes and try again.' }
  const r = await pausePlan(s, p.data)
  if (!r.ok) return { ok: false, message: r.message }
  refresh()
  return { ok: true, data: { pauseFrom: r.data.pauseFrom, resumeOn: r.data.resumeOn, nextChargeOn: r.data.nextChargeOn, minEndOn: dayBefore(r.data.minEndAt), minEndMoved: r.data.minEndMoved } }
}

export async function cancelPreviewAction(raw: unknown): Promise<PlanAnswer<CancelView>> {
  const s = await requireRole('owner')
  const p = planInput.safeParse(raw)
  if (!p.success) return { ok: false, message: 'We could not find that plan.' }
  const r = await previewPlanCancel(s, p.data)
  if (!r.ok) return { ok: false, message: r.message }
  return { ok: true, data: { endsOn: dayBefore(r.data.endsAt), heldByMinimum: r.data.heldByMinimum, inMinimumTerm: r.data.inMinimumTerm, remainingBilledVisits: r.data.remainingBilledVisits, lastVisitOn: r.data.lastVisitOn } }
}

export async function cancelAction(raw: unknown): Promise<PlanAnswer<CancelView>> {
  const s = await requireRole('owner')
  const p = planInput.safeParse(raw)
  if (!p.success) return { ok: false, message: 'We could not find that plan.' }
  if (!(await underLimit('plan_change', s.userId, 20, 3600))) return { ok: false, message: 'Too many tries. Wait a few minutes and try again.' }
  const r = await cancelPlan(s, p.data)
  if (!r.ok) return { ok: false, message: r.message }
  refresh()
  return { ok: true, data: { endsOn: dayBefore(r.data.endsAt), heldByMinimum: r.data.heldByMinimum, inMinimumTerm: r.data.inMinimumTerm, remainingBilledVisits: r.data.remainingBilledVisits, lastVisitOn: r.data.lastVisitOn } }
}
