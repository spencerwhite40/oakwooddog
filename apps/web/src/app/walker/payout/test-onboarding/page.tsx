import { notFound } from 'next/navigation'
import { Banner, Button, Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { activeFake } from '@/lib/stripe'
import { PageHead } from '@/components/walker/WalkerParts'
import { finishTestOnboardingAction } from '@/server/walkerPayoutActions'

export const metadata = { title: 'Test payout setup' }

/** Local runs only (no Stripe key): stands in for Stripe's hosted onboarding. With a real key it does not exist. */
export default async function TestOnboardingPage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  await requireRole('walker')
  if (!activeFake()) notFound()
  const { account } = await searchParams
  if (!account) notFound()
  return (
    <>
      <PageHead title="Test payout setup" lead="This stands in for Stripe's form while the app runs without Stripe keys." />
      <Banner tone="info">Nothing here is real. No bank or tax details are asked for or kept.</Banner>
      <Card as="section" className="flex flex-col gap-sm">
        <form action={finishTestOnboardingAction} className="flex flex-wrap gap-sm">
          <input type="hidden" name="account" value={account} />
          <Button type="submit" name="outcome" value="complete" size="lg">
            Finish setup
          </Button>
          <Button type="submit" name="outcome" value="incomplete" size="lg" variant="secondary">
            Leave a detail missing
          </Button>
        </form>
      </Card>
    </>
  )
}
