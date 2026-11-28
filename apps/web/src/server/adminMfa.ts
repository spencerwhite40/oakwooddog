'use server'

import { redirect } from 'next/navigation'
import { has } from '@/lib/env'
import { requireRole, supabase } from '@/lib/auth'

export type MfaStart = { factorId: string; qr?: string; secret?: string } | { error: string }

/** A-12 second step: the admin's TOTP factor, enrolling one the first time. */
export async function mfaStart(): Promise<MfaStart> {
  await requireRole('admin')
  if (!has.supabaseAuth()) redirect('/admin')
  const sb = await supabase()
  const { data } = await sb.auth.mfa.listFactors()
  const verified = data?.totp?.find((f) => f.status === 'verified')
  if (verified) return { factorId: verified.id }
  const { data: enrolled, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' })
  if (error || !enrolled) return { error: 'We could not start the second step. Try again.' }
  return { factorId: enrolled.id, qr: enrolled.totp.qr_code, secret: enrolled.totp.secret }
}

export async function mfaVerify(factorId: string, code: string): Promise<{ error: string } | void> {
  await requireRole('admin')
  if (!/^\d{6}$/.test(code)) return { error: 'Enter the 6-digit code from your authenticator app.' }
  const { error } = await (await supabase()).auth.mfa.challengeAndVerify({ factorId, code })
  if (error) return { error: 'That code did not work. Check the time on your phone and try the newest code.' }
  redirect('/admin')
}
