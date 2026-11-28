'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import type { CardSummary } from '@/lib/stripe'
import { retryMyPayment } from '@/server/billing'
import {
  authenticateTestCard,
  beginCardSetup,
  confirmTestCard,
  finishCardSetup,
  listCards,
  removeCard,
  setDefaultCard,
  type CardSetupState,
} from '@/server/payments'

/** P-05 and P-29 server actions. Every input is checked here and again in the domain functions. */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string; field?: string }

const id = z.string().min(3).max(255).regex(/^[A-Za-z0-9_]+$/)
const busy = { ok: false as const, message: 'Too many tries. Wait a few minutes and try again.' }

function done() {
  revalidatePath('/app/billing')
  revalidatePath('/app/book')
}

export async function startCardSetupAction(): Promise<ActionResult<{ setupIntentId: string; clientSecret: string }>> {
  const s = await requireRole('owner')
  if (!(await underLimit('card_setup', s.userId, 20, 3600))) return busy
  const r = await beginCardSetup(s)
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message }
}

const testCard = z.object({
  setupIntentId: id,
  number: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^\d{13,19}$/, 'Enter the card number.')),
  expMonth: z.coerce.number().int().min(1, 'Enter the month.').max(12, 'Enter the month.'),
  expYear: z.coerce
    .number()
    .int()
    .transform((y) => (y < 100 ? 2000 + y : y))
    .pipe(z.number().min(2024, 'Enter the year.').max(2100, 'Enter the year.')),
  cvc: z.string().regex(/^\d{3,4}$/, 'Enter the 3 or 4 digit code.'),
  makeDefault: z.boolean().default(true),
})

export async function confirmTestCardAction(raw: unknown): Promise<ActionResult<CardSetupState>> {
  const s = await requireRole('owner')
  const p = testCard.safeParse(raw)
  if (!p.success) {
    const issue = p.error.issues[0]
    return { ok: false, message: issue?.message ?? 'Check the card details.', field: String(issue?.path[0] ?? '') }
  }
  if (!(await underLimit('card_confirm', s.userId, 20, 3600))) return busy
  const r = await confirmTestCard(s, p.data)
  if (r.ok && r.data.status === 'saved') done()
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message }
}

export async function authenticateTestCardAction(raw: unknown): Promise<ActionResult<CardSetupState>> {
  const s = await requireRole('owner')
  const p = z.object({ setupIntentId: id, approve: z.boolean(), makeDefault: z.boolean().default(true) }).safeParse(raw)
  if (!p.success) return { ok: false, message: 'Try adding the card again.' }
  const r = await authenticateTestCard(s, p.data)
  if (r.ok && r.data.status === 'saved') done()
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message }
}

export async function finishCardSetupAction(raw: unknown): Promise<ActionResult<CardSetupState>> {
  const s = await requireRole('owner')
  const p = z.object({ setupIntentId: id, makeDefault: z.boolean().default(true) }).safeParse(raw)
  if (!p.success) return { ok: false, message: 'Try adding the card again.' }
  const r = await finishCardSetup(s, p.data)
  if (r.ok && r.data.status === 'saved') done()
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message }
}

export async function myCardsAction(): Promise<CardSummary[]> {
  const s = await requireRole('owner')
  return listCards(s.userId)
}

export async function makeDefaultCardAction(raw: unknown): Promise<ActionResult<true>> {
  const s = await requireRole('owner')
  const p = id.safeParse(raw)
  if (!p.success) return { ok: false, message: 'That card is not on your account.' }
  const r = await setDefaultCard(s, p.data)
  if (r.ok) done()
  return r.ok ? { ok: true, data: true } : { ok: false, message: r.message }
}

export async function removeCardAction(raw: unknown): Promise<ActionResult<true>> {
  const s = await requireRole('owner')
  const p = id.safeParse(raw)
  if (!p.success) return { ok: false, message: 'That card is not on your account.' }
  const r = await removeCard(s, p.data)
  if (r.ok) done()
  return r.ok ? { ok: true, data: true } : { ok: false, message: r.message }
}

export async function retryPaymentAction(raw: unknown): Promise<ActionResult<{ kind: string; message?: string }>> {
  const s = await requireRole('owner')
  const p = z.object({ orderId: z.string().uuid() }).safeParse(raw)
  if (!p.success) return { ok: false, message: 'We could not find that payment.' }
  if (!(await underLimit('payment_retry', s.userId, 10, 3600))) return busy
  const r = await retryMyPayment(s, p.data)
  if (!r.ok) return { ok: false, message: r.message }
  done()
  revalidatePath('/app/plans')
  if (r.data.kind === 'failed' || r.data.kind === 'paused') return { ok: false, message: r.data.message ?? 'Your card was declined.' }
  return { ok: true, data: r.data }
}
