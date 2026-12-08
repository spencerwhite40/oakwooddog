'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole, type Session } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { householdId } from '@/lib/owner'
import { underLimit } from '@/lib/rateLimit'
import { bookOneOff, offeredTimes, quoteBooking, type BookResult, type BookingQuote, type TimesResult } from '@/server/booking'
import { accessIsSet, confirmAccess } from '@/server/homeAccess'
import { previewPlan, startPlan, type PlanPreview, type StartPlanResult } from '@/server/plans'
import { bookStay, quoteStay, type StayQuote, type StayResult } from '@/server/sitting'
import { alternatives, joinWaitlist, leaveWaitlist, type Alternatives } from '@/server/waitlist'

/** O-02 server actions. The domain functions validate every field with zod; these add the session and limits. */

export type Answer<T> = { ok: true; data: T } | { ok: false; code: string; message: string }

const busy = { ok: false as const, code: 'RATE_LIMITED', message: 'Too many tries. Wait a few minutes and try again.' }
const obj = z.record(z.string(), z.unknown())
const NO_ACCESS = { ok: false as const, code: 'NO_ACCESS', message: 'Tell us how your walker gets in before you book.' }
const UNCONFIRMED = { ok: false as const, code: 'ACCESS_UNCONFIRMED', message: 'Check that your home access details are still right.' }

/**
 * Every booking needs home access set up (asked on the first booking), and the owner's word that the
 * saved details are still right (asked on every later one).
 */
async function accessReady(s: Session, raw: Record<string, unknown>) {
  const hh = await withUser(s.userId, householdId)
  if (!hh || !(await withUser(s.userId, (c) => accessIsSet(c, hh)))) return NO_ACCESS
  if (raw.accessConfirmed !== true) return UNCONFIRMED
  await confirmAccess(s.userId)
  return null
}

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
  const p = obj.safeParse(raw)
  if (!p.success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the booking details.' }
  if (!(await underLimit('book_pay', s.userId, 20, 3600))) return busy
  const gate = await accessReady(s, p.data)
  if (gate) return gate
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
  const p = obj.safeParse(raw)
  if (!p.success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the plan details.' }
  if (!(await underLimit('plan_start', s.userId, 10, 3600))) return busy
  const gate = await accessReady(s, p.data)
  if (gate) return gate
  const r = await startPlan(s, raw)
  revalidatePath('/app')
  revalidatePath('/app/plans')
  revalidatePath('/app/billing')
  return r
}

export async function quoteStayAction(raw: unknown): Promise<Answer<StayQuote>> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Pick your days.' }
  if (!(await underLimit('stay_quote', s.userId, 240, 3600))) return busy
  return quoteStay(s, raw)
}

export async function bookStayAction(raw: unknown): Promise<StayResult> {
  const s = await requireRole('owner')
  const p = obj.safeParse(raw)
  if (!p.success) return { ok: false, code: 'INVALID_INPUT', message: 'Check the stay details.' }
  if (!(await underLimit('stay_book', s.userId, 20, 3600))) return busy
  const gate = await accessReady(s, p.data)
  if (gate) return gate
  const r = await bookStay(s, raw)
  revalidatePath('/app')
  revalidatePath('/app/billing')
  return r
}

// ---------- taken times: suggestions and the waitlist ----------

export async function alternativesAction(raw: unknown): Promise<Answer<Alternatives>> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Choose a time.' }
  if (!(await underLimit('book_alts', s.userId, 120, 3600))) return busy
  return alternatives(s, raw)
}

export async function joinWaitlistAction(raw: unknown): Promise<Answer<{ id: string }>> {
  const s = await requireRole('owner')
  if (!obj.safeParse(raw).success) return { ok: false, code: 'INVALID_INPUT', message: 'Choose a time.' }
  if (!(await underLimit('waitlist_join', s.userId, 30, 3600))) return busy
  const r = await joinWaitlist(s, raw)
  revalidatePath('/app')
  revalidatePath('/app/book')
  return r
}

export async function leaveWaitlistAction(id: string): Promise<Answer<null>> {
  const s = await requireRole('owner')
  if (!(await underLimit('waitlist_leave', s.userId, 60, 3600))) return busy
  const done = await leaveWaitlist(s.userId, id)
  revalidatePath('/app')
  revalidatePath('/app/book')
  return done ? { ok: true, data: null } : { ok: false, code: 'NOT_FOUND', message: 'That request is already gone.' }
}
