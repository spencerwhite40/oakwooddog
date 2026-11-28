import type { Metadata } from 'next'
import { ResetForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Choose a new password', robots: { index: false } }

/** A-03 reset form, reached from the emailed link through /auth/callback. */
export default function Reset() {
  return (
    <>
      <h1 className="font-serif text-title">Choose a new password</h1>
      <ResetForm />
    </>
  )
}
