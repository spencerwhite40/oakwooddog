'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { clientIp, underLimit } from '@/lib/rateLimit'
import { acceptInvite } from './acceptInvite'

export type InviteFormState = { message?: string; errors?: Record<string, string>; values?: Record<string, string> }

const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim()

// Names are required only when a new account is made (acceptInvite checks); a signed-in invitee keeps theirs.
const schema = () =>
  z.object({
    token: z.string().min(20).max(100),
    firstName: z.string().max(60),
    lastName: z.string().max(60),
    // Supabase Auth keeps the password (length checked when the account is made); dev sign-in has none.
    password: z.string().max(128),
  })

/** A-13: accept an invite. Public and abusable, so it is rate limited per connection. */
export async function acceptInviteAction(_: InviteFormState, fd: FormData): Promise<InviteFormState> {
  const values = { firstName: str(fd, 'firstName'), lastName: str(fd, 'lastName') }
  const parsed = schema().safeParse({ token: str(fd, 'token'), ...values, password: String(fd.get('password') ?? '') })
  if (!parsed.success) {
    const errors: Record<string, string> = {}
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message
    return { errors, values, message: errors.token ? 'This invite link is not valid.' : 'Check the highlighted fields.' }
  }
  if (!(await underLimit('invite_accept', await clientIp(), 10, 3600))) return { message: 'Too many tries from here. Try again in an hour.', values }
  const r = await acceptInvite(parsed.data)
  if (!r.ok) return { message: r.message, values, errors: r.field ? { [r.field]: r.message } : undefined }
  redirect(r.home)
}
