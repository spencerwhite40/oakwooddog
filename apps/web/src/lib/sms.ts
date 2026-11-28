import 'server-only'
import { env, has } from './env'

/**
 * SMS adapter. With TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM set, a text goes through Twilio's
 * REST API. Without them it lands in the dev outbox (memory and the server log), which tests read. A failed
 * send is logged and reported to the caller; it never throws.
 */
export type Sms = { to: string; body: string; tag?: string }
export type SentSms = Sms & { id: string; at: string }

const g = globalThis as typeof globalThis & { __opcDevSms?: SentSms[] }
const outbox: SentSms[] = (g.__opcDevSms ??= [])
export const devSms = () => outbox as readonly SentSms[]
export const clearDevSms = () => void outbox.splice(0)

/** E.164 (+ and digits), or null when the value cannot be a phone number. Ten digits are taken as US. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.replace(/[^\d+]/g, '')
  const plain = cleaned.replace(/^\+/, '')
  if (!/^\d{10,15}$/.test(plain)) return null
  if (cleaned.startsWith('+')) return `+${plain}`
  return plain.length === 10 ? `+1${plain}` : `+${plain}`
}

export async function sendSms(m: Sms): Promise<{ ok: boolean; id?: string }> {
  const to = normalizePhone(m.to)
  if (!to) return { ok: false }
  const body = m.body.slice(0, 600)
  if (!has.sms()) {
    const sent = { ...m, to, body, id: `sms-dev-${outbox.length + 1}`, at: new Date().toISOString() }
    outbox.push(sent)
    if (outbox.length > 200) outbox.shift()
    if (env().APP_ENV !== 'test') console.info(`[sms:dev] to=${to} tag=${m.tag ?? ''}`)
    return { ok: true, id: sent.id }
  }
  try {
    const e = env()
    const auth = Buffer.from(`${e.TWILIO_ACCOUNT_SID}:${e.TWILIO_AUTH_TOKEN}`).toString('base64')
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(e.TWILIO_ACCOUNT_SID!)}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: e.TWILIO_FROM!, Body: body }),
    })
    if (!res.ok) throw new Error(`twilio ${res.status}`)
    const data = (await res.json()) as { sid?: string }
    return { ok: true, id: data.sid }
  } catch (err) {
    console.error('[sms] send failed', (err as Error).message)
    return { ok: false }
  }
}
