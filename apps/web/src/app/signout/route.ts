import { NextResponse, type NextRequest } from 'next/server'
import { signOut } from '@/lib/auth'

/** Pages that may ask the person to sign in again and come straight back (P-18 needs a fresh sign-in). */
const RETURN_TO = new Set(['/app/settings/privacy', '/walker/settings/privacy'])

/** POST only, so a link or image can't sign someone out. */
export async function POST(req: NextRequest) {
  await signOut()
  const url = new URL('/signin', req.url)
  const form = await req.formData().catch(() => null)
  const next = form?.get('next')
  if (typeof next === 'string' && RETURN_TO.has(next)) {
    url.searchParams.set('next', next)
    url.searchParams.set('reason', 'reauth')
  }
  return NextResponse.redirect(url, 303)
}
