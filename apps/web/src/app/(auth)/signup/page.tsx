import type { Metadata } from 'next'
import { SignUpForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Create an account' }

/** A-01 owner sign-up. Walkers apply through /work-with-us instead. */
export default function SignUp() {
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Create your account</h1>
        <p className="text-body text-secondary">
          Five quick fields. Next, you tell us about your dog once, and it is saved for every walk. Have not met us yet?{' '}
          <a href="/meet" className="underline underline-offset-4">
            Book your free meet and greet
          </a>{' '}
          first.
        </p>
      </div>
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
