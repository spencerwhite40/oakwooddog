import 'server-only'
import { getSession, supabase, type Session } from '@/lib/auth'
import { has } from '@/lib/env'

/**
 * Route handlers skip the admin layout, so each admin download checks the session itself: an active admin,
 * and with Supabase Auth the second factor, as requireAdmin does for pages (without its redirects).
 */
export async function adminFromRequest(): Promise<Session | null> {
  const s = await getSession()
  if (!s || s.role !== 'admin' || s.status !== 'active') return null
  if (has.supabaseAuth()) {
    const { data } = await (await supabase()).auth.mfa.getAuthenticatorAssuranceLevel()
    if (data?.currentLevel !== 'aal2') return null
  }
  return s
}
