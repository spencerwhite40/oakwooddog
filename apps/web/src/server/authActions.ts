'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { env, has } from '@/lib/env'
import { getSession, homeFor, signIn, signOut, signUp, supabase } from '@/lib/auth'
import { clientIp, underLimit } from '@/lib/rateLimit'
import { safeReturnPath } from '@/lib/safeRedirect'

export type AuthFormState = { ok?: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, string> }

const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim()

const signUpSchema = z.object({
  firstName: z.string().min(1, 'Enter your first name').max(60),
  lastName: z.string().min(1, 'Enter your last name').max(60),
  email: z.string().email('Enter a valid email'),
  phone: z.string().regex(/^[\d\s()+.-]{7,20}$/, 'Enter a phone number'),
  password: z.string().min(12, 'Use at least 12 characters').max(128),
  terms: z.literal('on', { message: 'Agree to the terms to continue' }),
})

/** A-01 owner sign-up. Supabase sends the verification email; the profile and household rows come from the auth trigger. */
export async function signUpAction(_: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = { firstName: str(fd, 'firstName'), lastName: str(fd, 'lastName'), email: str(fd, 'email'), phone: str(fd, 'phone') }
  const parsed = signUpSchema.safeParse({ ...values, password: String(fd.get('password') ?? ''), terms: fd.get('terms') ?? '' })
  if (!parsed.success) {
    const errors: Record<string, string> = {}
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message
    return { errors, values }
  }
  if (has.db() && !(await underLimit('signup', await clientIp(), 10, 3600))) {
    return { message: 'Too many sign-ups from here. Try again in an hour.', values }
  }
  const r = await signUp({ ...parsed.data, role: 'owner' })
  if (!r.ok) return { message: r.message, values }
  redirect(has.supabaseAuth() ? `/verify?email=${encodeURIComponent(parsed.data.email)}` : '/app')
}

/** A-02 sign in, routed by role. Repeated failures from one address are slowed down. */
export async function signInAction(_: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const email = str(fd, 'email')
  const password = String(fd.get('password') ?? '')
  const values = { email }
  if (!email || !password) return { errors: { ...(email ? {} : { email: 'Enter your email' }), ...(password ? {} : { password: 'Enter your password' }) }, values }
  // Three limits in 15 minutes: one address on one email, one email from anywhere (so guesses spread over
  // many addresses still stop) and one address across any emails (so one address can't try a list of them).
  if (has.db()) {
    const ip = await clientIp()
    const who = email.toLowerCase()
    if (
      !(await underLimit('signin', `${ip}|${who}`, 10, 900)) ||
      !(await underLimit('signin-email', who, 20, 900)) ||
      !(await underLimit('signin-ip', ip, 50, 900))
    ) {
      return { message: 'Too many tries. Wait 15 minutes, or reset your password.', values }
    }
  }
  const r = await signIn(email, password)
  if (!r.ok) return { message: r.message, values }
  const admin = fd.get('area') === 'admin'
  if (admin && r.role !== 'admin') {
    await signOut()
    return { message: 'That email and password do not match.', values }
  }
  if (r.role === 'admin' && has.supabaseAuth()) redirect('/admin/mfa')
  // Only same-site paths, so a crafted link can't send someone elsewhere after sign-in.
  redirect(safeReturnPath(str(fd, 'next'), homeFor(r.role)))
}

/** A-03: same message whether or not the email exists. */
export async function forgotAction(_: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const email = str(fd, 'email')
  if (!z.string().email().safeParse(email).success) return { errors: { email: 'Enter a valid email' }, values: { email } }
  if (has.db() && !(await underLimit('forgot', await clientIp(), 5, 3600))) {
    return { message: 'Too many requests. Try again in an hour.', values: { email } }
  }
  if (has.supabaseAuth()) {
    await (await supabase()).auth.resetPasswordForEmail(email, { redirectTo: `${env().SITE_URL}/auth/callback?next=/reset` })
  }
  return { ok: true, message: 'If an account uses that email, we sent a link to reset the password. It works once and expires in an hour.' }
}

export async function resetAction(_: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const password = String(fd.get('password') ?? '')
  if (password.length < 12) return { errors: { password: 'Use at least 12 characters' } }
  if (password !== String(fd.get('confirm') ?? '')) return { errors: { confirm: 'The passwords do not match' } }
  if (!has.supabaseAuth()) return { message: 'Password reset is not available yet.' }
  if (has.db() && !(await underLimit('reset', await clientIp(), 10, 3600))) return { message: 'Too many tries. Try again in an hour.' }
  const sb = await supabase()
  const { error } = await sb.auth.updateUser({ password })
  if (error) return { message: 'This reset link has expired. Ask for a new one.' }
  const s = await getSession()
  redirect(s ? homeFor(s.role) : '/signin')
}

/** A-04 resend the verification email. */
export async function resendVerifyAction(_: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const email = str(fd, 'email')
  if (!z.string().email().safeParse(email).success) return { errors: { email: 'Enter a valid email' }, values: { email } }
  if (has.db() && !(await underLimit('verify_resend', await clientIp(), 5, 3600))) return { message: 'Too many requests. Try again in an hour.' }
  if (has.supabaseAuth()) await (await supabase()).auth.resend({ type: 'signup', email, options: { emailRedirectTo: `${env().SITE_URL}/auth/callback` } })
  return { ok: true, message: 'We sent a new link. Check your inbox and spam folder.' }
}

export async function signOutAction() {
  await signOut()
  redirect('/signin')
}
