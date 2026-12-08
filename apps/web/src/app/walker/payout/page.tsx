import { redirect } from 'next/navigation'
import { CircleCheck, Clock, ExternalLink } from 'lucide-react'
import { Badge, Banner, Button, Card, Icon } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { WEEKDAYS } from '@/lib/walkerFormat'
import {
  PAYOUT_STATUS_WORDS,
  loadPayoutAccount,
  payoutAccountStatus,
  syncPayoutAccount,
} from '@/lib/walkerPayout'
import { PageHead } from '@/components/walker/WalkerParts'
import { startPayoutSetupAction } from '@/server/walkerPayoutActions'

export const metadata = { title: 'Payout account' }

const ERRORS: Record<string, string> = {
  busy: 'That was a lot of tries. Wait a few minutes and try again.',
  profile: 'We could not find your walker profile. Contact the Oakwood team.',
  test: 'That test account does not match yours. Start again.',
}

/**
 * WP-6.1 payout account. Stripe hosts the whole form (identity, tax details and bank account), so we never
 * see or keep any of it. Coming back from Stripe reads the account fresh, so the status is right at once.
 */
export default async function PayoutAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ return?: string; refresh?: string; error?: string }>
}) {
  const s = await requireRole('walker')
  // The business owner is not paid out; what the business earned is under admin Reports.
  if (s.role === 'admin') redirect('/admin/reports')
  const cfg = await getConfig()
  const q = await searchParams
  const a =
    q.return || q.refresh ? await syncPayoutAccount(s.userId) : await loadPayoutAccount(s.userId)
  if (!a) return <PageHead title="Payout account" lead="We could not find your walker profile." />
  const status = payoutAccountStatus(a)
  const ready = status === 'ready'
  return (
    <>
      <PageHead
        title="Payout account"
        lead={`Your pay goes to your bank each ${WEEKDAYS[cfg.payouts.weekday]} for the week before.`}
      />
      {q.error && ERRORS[q.error] ? <Banner tone="error">{ERRORS[q.error]}</Banner> : null}
      {q.return && ready ? (
        <Banner tone="success">Your payout account is ready. Thank you.</Banner>
      ) : null}
      {q.return && !ready ? (
        <Banner tone="warning">
          Stripe still needs a few details before payouts can start. Pick up where you left off
          below.
        </Banner>
      ) : null}
      {q.refresh ? (
        <Banner tone="info">That setup link ran out. Press the button to get a fresh one.</Banner>
      ) : null}
      <Card as="section" aria-labelledby="payout-status" className="flex flex-col gap-sm">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <h2 id="payout-status" className="text-heading">
            Status
          </h2>
          <Badge
            tone={ready ? 'success' : status === 'not_started' ? 'neutral' : 'warning'}
            icon={ready ? CircleCheck : Clock}
          >
            {PAYOUT_STATUS_WORDS[status]}
          </Badge>
        </div>
        {ready ? (
          <p className="text-body text-secondary">
            Payouts are on. To change your bank account or tax details, open Stripe from the button
            below.
          </p>
        ) : (
          <p className="text-body text-secondary">
            You can claim walks before this is done. Your earnings are safe and wait for you, and
            they go out once your account is ready.
          </p>
        )}
        {a.requirementsDue.length && !ready ? (
          <p className="text-small text-secondary">
            Stripe is asking for{' '}
            {a.requirementsDue.length === 1
              ? 'one more detail'
              : `${a.requirementsDue.length} more details`}
            .
          </p>
        ) : null}
        <form action={startPayoutSetupAction}>
          <Button type="submit" size="lg" variant={ready ? 'secondary' : 'primary'}>
            {ready
              ? 'Update in Stripe'
              : status === 'not_started'
                ? 'Set up payouts'
                : 'Finish setup'}
            <Icon icon={ExternalLink} />
          </Button>
        </form>
      </Card>
      <Card as="section" aria-labelledby="payout-how" className="flex flex-col gap-sm">
        <h2 id="payout-how" className="text-heading">
          How it works
        </h2>
        <ul className="ml-lg flex list-disc flex-col gap-xs text-body">
          <li>
            Stripe, our payments partner, asks for your name, date of birth, tax details and bank
            account.
          </li>
          <li>We never see your bank or tax numbers. Stripe sends your tax form each January.</li>
          <li>We never ask for these details by email or text.</li>
        </ul>
      </Card>
    </>
  )
}
