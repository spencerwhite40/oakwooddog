import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { MfaStep } from '@/components/auth/MfaStep'

export const metadata: Metadata = { title: 'Second step', robots: { index: false } }
export const dynamic = 'force-dynamic'

export default async function AdminMfa() {
  await requireRole('admin')
  return (
    <main id="main" className="flex min-h-screen flex-col items-center bg-page px-md py-2xl">
      <Card variant="floating" padding="lg" className="flex w-full max-w-prose flex-col gap-lg">
        <h1 className="font-serif text-title">Confirm it's you</h1>
        <MfaStep />
      </Card>
    </main>
  )
}
