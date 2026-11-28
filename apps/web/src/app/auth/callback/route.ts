import { NextResponse, type NextRequest } from 'next/server'
import { has } from '@/lib/env'
import { getSession, homeFor, supabase } from '@/lib/auth'
import { safeReturnPath } from '@/lib/safeRedirect'

/** Lands email verification and password-reset links: trades the one-time code for a session. */
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  // Only a path on this site: "/\evil.example" would resolve to another host.
  const next = safeReturnPath(url.searchParams.get('next'), '')
  if (!has.supabaseAuth() || !code) return NextResponse.redirect(new URL('/signin', url))
  const { error } = await (await supabase()).auth.exchangeCodeForSession(code)
  if (error) return NextResponse.redirect(new URL('/signin?reason=expired', url))
  const s = await getSession()
  return NextResponse.redirect(new URL(next || (s ? homeFor(s.role) : '/signin?reason=verified'), url))
}
