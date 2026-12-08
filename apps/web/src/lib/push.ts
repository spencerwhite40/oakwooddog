import 'server-only'
import { withService } from './db'
import { env } from './env'

/**
 * Push to the walker app (WP-4.2) through an adapter with a fake, like mail and payments.
 * - Expo's push service when EXPO_ACCESS_TOKEN is set (OG-A-03), and on staging and production even without
 *   one: Expo only needs the token when "enhanced push security" is turned on for the project.
 * - Otherwise (local work and tests) the fake: messages are kept in memory (tests read them) and logged without their text,
 *   so the app and every test run with no Expo account.
 * A token Expo reports as no longer registered is removed.
 */

export type PushMessage = { to: string; title: string; body: string; data?: Record<string, unknown>; sound?: 'default' }
export type PushTicket = { ok: true; id?: string } | { ok: false; error: string; unregistered: boolean }
export interface PushSender {
  mode: 'expo' | 'fake'
  send(messages: PushMessage[]): Promise<PushTicket[]>
}

const EXPO_URL = 'https://exp.host/--/api/v2/push/send'

export const fakePushOutbox: PushMessage[] = []

class FakePush implements PushSender {
  mode = 'fake' as const
  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    fakePushOutbox.push(...messages)
    for (const m of messages) console.info('[push:fake]', m.title)
    return messages.map(() => ({ ok: true as const }))
  }
}

type ExpoTicket = { status: string; id?: string; message?: string; details?: { error?: string } }

export class ExpoPush implements PushSender {
  mode = 'expo' as const
  constructor(
    private token: string | null,
    private fetcher: typeof fetch = fetch,
  ) {}
  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    const out: PushTicket[] = []
    // Expo takes up to 100 messages per request.
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100)
      try {
        const res = await this.fetcher(EXPO_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
          body: JSON.stringify(chunk),
          signal: AbortSignal.timeout(8000),
        })
        const body = (await res.json().catch(() => ({}))) as { data?: ExpoTicket[] }
        const data = body.data ?? []
        chunk.forEach((_, j) => {
          const t = data[j]
          if (res.ok && t?.status === 'ok') out.push({ ok: true, id: t.id })
          else out.push({ ok: false, error: t?.message ?? `push failed (${res.status})`, unregistered: t?.details?.error === 'DeviceNotRegistered' })
        })
      } catch (e) {
        chunk.forEach(() => out.push({ ok: false, error: (e as Error).message, unregistered: false }))
      }
    }
    return out
  }
}

export function pushSender(fetcher?: typeof fetch): PushSender {
  const e = env()
  if (e.EXPO_ACCESS_TOKEN) return new ExpoPush(e.EXPO_ACCESS_TOKEN, fetcher)
  return e.APP_ENV === 'production' || e.APP_ENV === 'staging' ? new ExpoPush(null, fetcher) : new FakePush()
}

/** Send one notification to every device the user registered. */
export async function pushToUser(userId: string, msg: Omit<PushMessage, 'to'>, sender: PushSender = pushSender()): Promise<{ sent: number; removed: number }> {
  const tokens = await withService(async (c) => (await c.query(`select token from public.push_tokens where user_id = $1`, [userId])).rows.map((r) => r.token as string))
  if (!tokens.length) return { sent: 0, removed: 0 }
  const tickets = await sender.send(tokens.map((to) => ({ ...msg, to, sound: 'default' as const })))
  const dead = tokens.filter((_, i) => {
    const t = tickets[i]
    return t != null && !t.ok && t.unregistered
  })
  if (dead.length) await withService((c) => c.query(`delete from public.push_tokens where token = any ($1)`, [dead]))
  return { sent: tickets.filter((t) => t.ok).length, removed: dead.length }
}

/**
 * Register this device for the signed-in user. A token moves with the device: if another account used it
 * before, it now belongs to this one. That is a server write, since the old row is not this user's under RLS.
 */
export async function registerPushToken(userId: string, token: string, platform: 'ios' | 'android') {
  await withService((c) =>
    c.query(
      `insert into public.push_tokens (user_id, token, platform) values ($1, $2, $3)
       on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform`,
      [userId, token, platform],
    ),
  )
}

export async function removePushToken(userId: string, token: string) {
  await withService((c) => c.query(`delete from public.push_tokens where user_id = $1 and token = $2`, [userId, token]))
}
