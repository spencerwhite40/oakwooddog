import type { Metadata } from 'next'
import { ResendVerifyForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Confirm your email', robots: { index: false } }

/** A-04 verify email. The link in the email lands on /auth/callback, which signs the person in. */
export default async function Verify({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  const { email } = await searchParams
  return (
    <>
      <h1 className="font-serif text-title">Confirm your email</h1>
      <p className="text-body">
        One last step. We sent a link to {email ? <strong>{email}</strong> : 'your email'}. Open it to finish creating your account. If it is not there in a minute, check
        your spam folder.
      </p>
      <ResendVerifyForm email={email} />
      <a href="/signup" className="inline-flex min-h-tap items-center self-start text-body underline underline-offset-4">
        Use a different email
      </a>
    </>
  )
}
