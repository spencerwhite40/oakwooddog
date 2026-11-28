import { notFound } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Banner, Card, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { holdLabel, loadHoldChoice } from '@/server/weatherHolds'
import { WeatherHoldChoice } from '@/components/owner/WeatherHoldChoice'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Walk cancelled for weather' }

/** O-18 weather hold: what happened, that nothing was charged, and the P-19 choice within 24 hours. */
export default async function HoldPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireRole('owner')
  const { id } = await params
  const cfg = await getConfig()
  const v = await loadHoldChoice(s, id, cfg)
  if (!v) notFound()
  const tz = cfg.timezone
  return (
    <>
      <h1 className="font-serif text-title">Your walk was cancelled for weather</h1>
      <Banner tone="info" title={`${v.service} for ${v.dogs}, ${holdLabel(new Date(v.start), tz)}`}>
        We paused walks from {holdLabel(new Date(v.hold.startsAt), tz)} to {holdLabel(new Date(v.hold.endsAt), tz)} to keep dogs and walkers safe: {v.hold.reason}. You are not charged for this walk, and
        the full {formatCents(v.priceCents)} is on your account as credit.
      </Banner>

      {v.choice ? (
        <Card className="flex flex-col gap-sm" role="status">
          <p className="text-body">
            {v.choice.kind === 'refund'
              ? `You chose a refund. ${formatCents(v.choice.refundCents)} is on its way back to your card.`
              : v.choice.kind === 'reschedule'
                ? `You moved this walk to ${v.choice.newStart ? holdLabel(new Date(v.choice.newStart), tz) : 'a new time'}. It was paid from your credit.`
                : 'You chose to keep the credit. It comes off your next walk on its own.'}
          </p>
          <a href="/app" className={buttonClasses('secondary')}>
            Back to your walks
          </a>
        </Card>
      ) : v.canChoose ? (
        <Card className="flex flex-col gap-md">
          <p className="text-body">
            Choose by {holdLabel(new Date(v.deadline), tz)}. If you do nothing, the credit stays on your account. Your credit balance is {formatCents(v.creditBalanceCents)}.
          </p>
          <WeatherHoldChoice shiftId={v.shiftId} priceCents={v.priceCents} refundableCents={v.refundableCents} times={v.times} />
        </Card>
      ) : (
        <Card className="flex flex-col gap-sm">
          <p className="text-body">The 24 hours to choose have passed, so the {formatCents(v.priceCents)} stays on your account as credit. It comes off your next walk on its own.</p>
          <a href="/app/book" className={buttonClasses('primary')}>
            Book a walk
          </a>
        </Card>
      )}
    </>
  )
}
