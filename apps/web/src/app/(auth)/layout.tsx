import type { ReactNode } from 'react'
import { Card, Monogram } from '@opc/ui'

/** Sign-up, sign-in and onboarding shell: logo, then one card. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="flex min-h-screen flex-col items-center gap-lg bg-page px-md py-2xl">
      <a href="/" className="inline-flex min-h-tap items-center gap-sm text-primary">
        <Monogram />
        <span className="font-serif text-heading font-normal">Oakwood Pet Care</span>
      </a>
      <Card variant="floating" padding="lg" className="flex w-full max-w-prose flex-col gap-lg">
        {children}
      </Card>
    </main>
  )
}
