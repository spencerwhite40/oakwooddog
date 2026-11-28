import type { Metadata } from 'next'
import { SignUpForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Create an account' }

/** A-01 owner sign-up. Walkers apply through /work-with-us instead. */
export default function SignUp() {
  return (
    <>
      <h1 className="font-serif text-title">Create your account</h1>
      <SignUpForm />
      <p className="text-body">
        Already have an account?{' '}
        <a href="/signin" className="underline underline-offset-4">
          Sign in
        </a>
      </p>
    </>
  )
}
