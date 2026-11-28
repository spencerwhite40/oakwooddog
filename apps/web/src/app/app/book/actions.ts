'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { bookOneOff, offeredTimes, quoteBooking, type BookResult, type BookingQuote, type TimesResult } from '@/server/booking'
import { previewPlan, startPlan, type PlanPreview, type StartPlanResult } from '@/server/plans'

/** O-02 server actions. The domain functions validate every field with zod; these add the session and limits. */

export type Answer<T> = { ok: true; data: T } | { ok: false; code: string; message: string }

const busy = { ok: false as const, code: 'RATE_LIMITED', message: 'Too many tries. Wait a few minutes and try again.' }
const obj = z.record(z.string(), z.unknown())

export async function timesAction(raw: unknown): Promise<Answer<TimesResult>> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Choose a day.' }
  if (!(await underLimit('book_times', s.userId, 240, 3600))) return busy
  return offeredTimes(s, raw)
}

export async function quoteAction(raw: unknown): Promise<Answer<Omit<BookingQuote, 'dogs'>>> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Choose a time.' }
  if (!(await underLimit('book_quote', s.userId, 240, 3600))) return busy
  const r = await quoteBooking(s, raw)
  if (!r.ok) return r
  const { dogs: _dogs, ...rest } = r.data
  return { ok: true, data: rest }
}

export async function bookAction(raw: unknown): Promise<BookResult> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the booking details.' }
  if (!(await underLimit('book_pay', s.userId, 20, 3600))) return busy
  const r = await bookOneOff(s, raw)
  revalidatePath('/app')
  revalidatePath('/app/billing')
  return r
}

export async function planPreviewAction(raw: unknown): Promise<Answer<PlanPreview>> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the plan details.' }
  if (!(await underLimit('plan_preview', s.userId, 120, 3600))) return busy
  return previewPlan(s, raw)
}

export async function startPlanAction(raw: unknown): Promise<StartPlanResult> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the plan details.' }
  if (!(await underLimit('plan_start', s.userId, 10, 3600))) return busy
  const r = await startPlan(s, raw)
  revalidatePath('/app')
  revalidatePath('/app/plans')
  revalidatePath('/app/billing')
  return r
}
