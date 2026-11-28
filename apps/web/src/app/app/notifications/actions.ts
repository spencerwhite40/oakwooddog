'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { markAllRead, markRead, savePrefs, type NotificationPrefs } from '@/server/notifications'

/** O-19 and O-15 server actions. */

export type NotifyAnswer<T> = { ok: true; data: T } | { ok: false; message: string }

export async function markReadAction(ids: unknown): Promise<NotifyAnswer<number>> {
  const s = await requireRole('owner', 'walker')
  const r = await markRead(s, ids)
  if (r.ok) revalidatePath('/app', 'layout')
  return r.ok ? r : { ok: false, message: r.message }
}

export async function markAllReadAction(): Promise<NotifyAnswer<number>> {
  const s = await requireRole('owner', 'walker')
  const r = await markAllRead(s)
  if (r.ok) revalidatePath('/app', 'layout')
  return r.ok ? r : { ok: false, message: r.message }
}

export async function savePrefsAction(raw: unknown): Promise<NotifyAnswer<NotificationPrefs>> {
  const s = await requireRole('owner')
  if (!(await underLimit('notify_prefs', s.userId, 30, 3600))) return { ok: false, message: 'Too many changes. Wait a few minutes and try again.' }
  const r = await savePrefs(s, raw)
  if (r.ok) revalidatePath('/app/settings')
  return r.ok ? r : { ok: false, message: r.message }
}
