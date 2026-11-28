'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { has } from '@/lib/env'
import { requireRole, supabase } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'

export type MfaStart = { factorId: string; qr?: string; secret?: string } | { error: string }

/** A-12 second step: the admin's TOTP factor, enrolling one the first time. */
export async function mfaStart(): Promise<MfaStart> {
  const s = await requireRole('admin')
  if (!has.supabaseAuth()) redirect('/admin')
  if (!(await underLimit('mfa-start', s.userId, 10, 600))) return { error: 'Too many tries. Wait a few minutes and try again.' }
  const sb = await supabase()
  const { data } = await sb.auth.mfa.listFactors()
  const verified = data?.totp?.find((f) => f.status === 'verified')
  if (verified) return { factorId: verified.id }
  const { data: enrolled, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' })
  if (error || !enrolled) return { error: 'We could not start the second step. Try again.' }
  return { factorId: enrolled.id, qr: enrolled.totp.qr_code, secret: enrolled.totp.secret }
}

const verifyShape = z.object({ factorId: z.string().min(1).max(100), code: z.string().regex(/^\d{6}$/) })

export async function mfaVerify(factorId: string, code: string): Promise<{ error: string } | void> {
  const s = await requireRole('admin')
  const v = verifyShape.safeParse({ factorId, code })
  if (!v.success) return { error: 'Enter the 6-digit code from your authenticator app.' }
  // Five tries in 15 minutes for this admin, so a code cannot be guessed.
  if (!(await underLimit('mfa-verify', s.userId, 5, 900))) return { error: 'Too many tries. Wait 15 minutes and try again.' }
  const { error } = await (await supabase()).auth.mfa.challengeAndVerify(v.data)
  if (error) return { error: 'That code did not work. Check the time on your phone and try the newest code.' }
  redirect('/admin')
}
