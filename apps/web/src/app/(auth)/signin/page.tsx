import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSession, homeFor } from '@/lib/auth'
import { SignInForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Sign in', robots: { index: false } }

const NOTICES: Record<string, string> = {
  deactivated: 'This account is closed. Contact us if you think that is a mistake.',
  expired: 'You were signed out after a while without activity. Sign in again.',
  verified: 'Your email is confirmed. Sign in to continue.',
  reauth: 'Sign in again to close your account. You will come straight back.',
}

/** A-02 sign in. */
export default async function SignIn({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const sp = await searchParams
  const s = await getSession()
  if (s && !sp.reason) redirect(homeFor(s.role))
  return (
    <>
      <h1 className="font-serif text-title">Sign in</h1>
      <SignInForm next={sp.next} notice={sp.reason ? NOTICES[sp.reason] : undefined} />
      <div className="flex flex-col gap-xs text-body">
        <a href="/forgot" className="inline-flex min-h-tap items-center self-start underline underline-offset-4">
          Forgot your password?
        </a>
        <p>
          New here?{' '}
          <a href="/signup" className="underline underline-offset-4">
            Create an account
          </a>
        </p>
      </div>
    </>
  )
}
