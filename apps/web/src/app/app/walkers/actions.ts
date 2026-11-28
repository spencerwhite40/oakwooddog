'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { blockWalker, unblockWalker } from '@/server/myWalkers'

/** O-10 and P-08 server actions. */

export type WalkerAnswer = { ok: true; released: number } | { ok: false; message: string }

export async function blockWalkerAction(raw: unknown): Promise<WalkerAnswer> {
  const s = await requireRole('owner')
  const r = await blockWalker(s, raw)
  if (!r.ok) return { ok: false, message: r.message }
  revalidatePath('/app/walkers')
  revalidatePath('/app/walks')
  return { ok: true, released: r.data.released }
}

export async function unblockWalkerAction(raw: unknown): Promise<WalkerAnswer> {
  const s = await requireRole('owner')
  const r = await unblockWalker(s, raw)
  if (!r.ok) return { ok: false, message: r.message }
  revalidatePath('/app/walkers')
  return { ok: true, released: 0 }
}
