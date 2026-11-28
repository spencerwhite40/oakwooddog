import 'server-only'
import { Resend } from 'resend'
import { env, has } from './env'

/** `text` is always sent; `html` is the branded version from src/emails when there is one. */
export type Mail = { to: string | string[]; subject: string; text: string; html?: string; replyTo?: string; tag?: string }
export type SentMail = Mail & { id: string; at: string }

/**
 * Email goes through Resend when RESEND_API_KEY is set. Without it, messages land in the dev outbox
 * (memory plus the server log), which tests read and /dev/mail shows. Mail never blocks a form:
 * a failed send is logged and the caller carries on.
 */
// Kept on globalThis so every route bundle in one dev server shares the same list (/dev/mail reads it).
const g = globalThis as typeof globalThis & { __opcDevOutbox?: SentMail[] }
const outbox: SentMail[] = (g.__opcDevOutbox ??= [])
export const devOutbox = () => outbox as readonly SentMail[]
export const clearDevOutbox = () => void outbox.splice(0)

let client: Resend | undefined

export async function sendMail(m: Mail): Promise<{ ok: boolean; id?: string }> {
  if (!has.mail()) {
    const sent = { ...m, id: `dev-${outbox.length + 1}`, at: new Date().toISOString() }
    outbox.push(sent)
    if (outbox.length > 200) outbox.shift()
    if (env().APP_ENV !== 'test') console.info(`[mail:dev] to=${[m.to].flat().join(',')} subject="${m.subject}"`)
    return { ok: true, id: sent.id }
  }
  try {
    client ??= new Resend(env().RESEND_API_KEY)
    const { data, error } = await client.emails.send({
      from: env().MAIL_FROM,
      to: m.to,
      subject: m.subject,
      text: m.text,
      html: m.html,
      replyTo: m.replyTo,
      tags: m.tag ? [{ name: 'kind', value: m.tag }] : undefined,
    })
    if (error) throw new Error(error.message)
    return { ok: true, id: data?.id }
  } catch (e) {
    console.error('[mail] send failed', (e as Error).message)
    return { ok: false }
  }
}

export function adminAlertAddress(): string | null {
  return env().ADMIN_ALERT_EMAIL ?? env().ADMIN_EMAIL ?? null
}
