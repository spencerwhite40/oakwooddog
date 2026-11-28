'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { rateWalk, skipRating } from '@/server/ownerWalks'
import { cancelPreviews, cancelWalk, quoteReschedule, rescheduleTimes, rescheduleWalk, type CancelPreview, type CancelResult, type RescheduleQuote, type RescheduleResult, type RescheduleTimes } from '@/server/walkChanges'

/** P-02, P-03 and P-04 server actions. Inputs are checked again with zod in the server modules. */

export type Answer<T> = { ok: true; data: T } | { ok: false; message: string; code?: string }

function refresh(shiftId?: string) {
  revalidatePath('/app/walks')
  revalidatePath('/app')
  revalidatePath('/app/credit')
  revalidatePath('/app/billing')
  if (shiftId) revalidatePath(`/app/walks/${shiftId}`)
}

const sid = (raw: unknown) => (raw && typeof raw === 'object' && 'shiftId' in raw && typeof raw.shiftId === 'string' ? raw.shiftId : undefined)

export async function cancelPreviewAction(raw: unknown): Promise<Answer<CancelPreview>> {
  const s = await requireRole('owner')
  const id = sid(raw)
  if (!id) return { ok: false, message: 'We could not find that walk.' }
  const p = (await cancelPreviews(s, [id]))[id]
  return p ? { ok: true, data: p } : { ok: false, message: 'This walk can no longer be cancelled here.' }
}

export async function cancelWalkAction(raw: unknown): Promise<CancelResult> {
  const s = await requireRole('owner')
  if (!(await underLimit('walk_change', s.userId, 30, 3600))) return { ok: false, code: 'RATE_LIMITED', message: 'Too many changes. Wait a few minutes and try again.' }
  const r = await cancelWalk(s, raw)
  if (r.ok) refresh(sid(raw))
  return r
}

export async function rescheduleTimesAction(raw: unknown): Promise<Answer<RescheduleTimes>> {
  const s = await requireRole('owner')
  if (!(await underLimit('walk_times', s.userId, 240, 3600))) return { ok: false, message: 'Too many tries. Wait a few minutes and try again.' }
  const r = await rescheduleTimes(s, raw)
  return r.ok ? r : { ok: false, message: r.message, code: r.code }
}

export async function rescheduleQuoteAction(raw: unknown): Promise<Answer<RescheduleQuote>> {
  const s = await requireRole('owner')
  const r = await quoteReschedule(s, raw)
  return r.ok ? r : { ok: false, message: r.message, code: r.code }
}

export async function rescheduleWalkAction(raw: unknown): Promise<RescheduleResult> {
  const s = await requireRole('owner')
  if (!(await underLimit('walk_change', s.userId, 30, 3600))) return { ok: false, code: 'RATE_LIMITED', message: 'Too many changes. Wait a few minutes and try again.' }
  const r = await rescheduleWalk(s, raw)
  if (r.ok) refresh(sid(raw))
  return r
}

export async function rateWalkAction(raw: unknown): Promise<Answer<true>> {
  const s = await requireRole('owner')
  const r = await rateWalk(s, raw)
  if (r.ok) refresh(sid(raw))
  return r.ok ? r : { ok: false, message: r.message, code: r.code }
}

export async function skipRatingAction(raw: unknown): Promise<Answer<true>> {
  const s = await requireRole('owner')
  const r = await skipRating(s, raw)
  if (r.ok) refresh(sid(raw))
  return r.ok ? r : { ok: false, message: r.message, code: r.code }
}
