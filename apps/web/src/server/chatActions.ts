'use server'

import { requireRole } from '@/lib/auth'
import { loadThread, sendMessage, type ChatMessage, type ThreadSummary } from './chat'

/** O-11 and W-15 server actions, shared by owners and walkers. The sender always comes from the session. */

export type ChatAnswer<T> = { ok: true; data: T } | { ok: false; message: string; code?: string }

export async function sendChatAction(raw: unknown): Promise<ChatAnswer<{ blocked: boolean; notice: string | null }>> {
  const s = await requireRole('owner', 'walker')
  const r = await sendMessage(s, raw)
  return r.ok ? { ok: true, data: { blocked: r.data.blocked, notice: r.data.notice } } : { ok: false, message: r.message, code: r.code }
}

/** Polled by the open thread for new messages; reading marks it read. */
export async function refreshThreadAction(threadId: unknown): Promise<ChatAnswer<{ thread: ThreadSummary; messages: ChatMessage[] }>> {
  const s = await requireRole('owner', 'walker')
  const t = typeof threadId === 'string' ? await loadThread(s, threadId) : null
  return t ? { ok: true, data: t } : { ok: false, message: 'We could not find that conversation.' }
}
