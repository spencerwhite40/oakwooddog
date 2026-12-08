import type { Metadata } from 'next'
import { ForgotForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Reset your password', robots: { index: false } }

/** A-03 forgot password. */
export default function Forgot() {
  return (
    <>
      <h1 className="font-serif text-title">Reset your password</h1>
      <p className="text-body text-secondary">Enter your email and we will send you a link to choose a new password.</p>
      <ForgotForm />
      <a href="/signin" className="inline-flex min-h-tap items-center self-start text-body underline underline-offset-4">
        Back to sign in
      </a>
    </>
  )
}
