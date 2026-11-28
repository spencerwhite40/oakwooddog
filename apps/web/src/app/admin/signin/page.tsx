import type { Metadata } from 'next'
import { Card, Monogram } from '@opc/ui'
import { SignInForm } from '@/components/auth/AuthForms'

export const metadata: Metadata = { title: 'Admin sign in', robots: { index: false } }

/** A-12 admin sign-in: email and password, then the second-factor step. */
export default async function AdminSignIn({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams
  return (
    <main id="main" className="flex min-h-screen flex-col items-center gap-lg bg-page px-md py-2xl">
      <span className="inline-flex items-center gap-sm text-primary">
        <Monogram />
        <span className="font-serif text-heading font-normal">Oakwood Pet Care admin</span>
      </span>
      <Card variant="floating" padding="lg" className="flex w-full max-w-prose flex-col gap-lg">
        <h1 className="font-serif text-title">Admin sign in</h1>
        <SignInForm area="admin" notice={reason === 'expired' ? 'You were signed out after a while without activity.' : undefined} />
      </Card>
    </main>
  )
}
