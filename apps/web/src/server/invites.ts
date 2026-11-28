import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { env } from '@/lib/env'
import { sendMail } from '@/lib/mail'
import { ADMIN_ROLE_LABEL, INVITE_DAYS, type AdminRole } from './adminRecordsTypes'

/**
 * A-13 invite links. The link carries a random token; the database keeps only its SHA-256, so a leaked
 * invites table cannot be turned into working links. Tokens are single use and expire after INVITE_DAYS.
 */
export function newInviteToken(now = new Date()): { token: string; hash: string; expiresAt: Date } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashInviteToken(token), expiresAt: new Date(now.getTime() + INVITE_DAYS * 86_400_000) }
}

export const hashInviteToken = (token: string) => createHash('sha256').update(token).digest('hex')

export const inviteUrl = (token: string) => `${env().SITE_URL}/invite/${token}`

const until = (d: Date) => d.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric' })

/** Team invite (D-17). Sent through the mail adapter, so in dev it lands in the outbox. */
export function sendAdminInvite(a: { to: string; role: AdminRole; inviter: string; token: string; expiresAt: Date }) {
  return sendMail({
    to: a.to,
    subject: 'You are invited to the Oakwood Pet Care team',
    tag: 'admin_invite',
    text: `Hi,\n\n${a.inviter} invited you to the Oakwood Pet Care admin team as ${ADMIN_ROLE_LABEL[a.role]}.\n\nSet up your account here:\n${inviteUrl(a.token)}\n\nThe link works once and until ${until(a.expiresAt)}. You will set a password and a second sign-in step.\n\nIf you were not expecting this, you can ignore it.\n\nOakwood Pet Care`,
  })
}

/** Approved application with no account yet (D-06): a link to create a pre-approved walker account. */
export function sendWalkerInvite(a: { to: string; name: string; token: string; expiresAt: Date; message: string | null }) {
  const first = a.name.split(' ')[0] || 'there'
  return sendMail({
    to: a.to,
    subject: 'Welcome to Oakwood Pet Care walkers',
    tag: 'walker_invite',
    text: `Hi ${first},\n\nGood news: we approved your application to walk with Oakwood Pet Care.${a.message ? `\n\n${a.message}` : ''}\n\nCreate your walker account here:\n${inviteUrl(a.token)}\n\nThe link works once and until ${until(a.expiresAt)}. Next you will sign the walker agreement, finish training and set up payouts. Then the open board unlocks.\n\nOakwood Pet Care`,
  })
}
