'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'

/**
 * P-23, walker side: accept or decline an offer an admin sent. Accepting claims the walk through the same
 * claim path as the board (pay locks at that moment); an expired or closed offer is refused.
 */

type Result = { ok: true } | { ok: false; code: string; message: string }
const id = z.string().uuid()

export async function acceptOffer(offerId: string): Promise<Result> {
  const s = await requireRole('walker')
  if (!id.safeParse(offerId).success) return { ok: false, code: 'NOT_FOUND', message: 'Offer not found.' }
  const r = await withUser(s.userId, (c) => rpc(c, 'accept_offer', [offerId]))
  if (!r.ok) return r
  revalidatePath('/walker')
  return { ok: true }
}

export async function declineOffer(offerId: string): Promise<Result> {
  const s = await requireRole('walker')
  if (!id.safeParse(offerId).success) return { ok: false, code: 'NOT_FOUND', message: 'Offer not found.' }
  const r = await withUser(s.userId, (c) => rpc(c, 'decline_offer', [offerId]))
  if (!r.ok) return r
  revalidatePath('/walker')
  return { ok: true }
}
