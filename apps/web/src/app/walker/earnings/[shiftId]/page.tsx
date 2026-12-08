import { notFound, redirect } from 'next/navigation'
import { Badge, Card, PriceLine, Receipt } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadPayDetail } from '@/lib/walkerEarnings'
import { minutesWords, when } from '@/lib/walkerFormat'
import { PageHead, PayBreakdownView } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Pay detail' }

const KIND_WORDS: Record<string, string> = {
  shift: 'Walk pay',
  cancellation_pay: 'Late cancel pay from the owner’s fee',
}
const REASON_WORDS: Record<string, string> = { late_cancel: 'Late release', no_show: 'Missed walk' }

/** W-10 pay detail: how the locked pay was built, what was paid and what was taken off. */
export default async function PayDetailPage({ params }: { params: Promise<{ shiftId: string }> }) {
  const s = await requireRole('walker')
  // The business owner is not paid out; what the business earned is under admin Reports.
  if (s.role === 'admin') redirect('/admin/reports')
  const { shiftId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(shiftId)) notFound()
  const cfg = await getConfig()
  const p = await loadPayDetail(s.userId, shiftId, cfg)
  if (!p) notFound()
  return (
    <>
      <PageHead title={p.serviceName} lead={when(p.start)}>
        {p.walkedSeconds != null ? (
          <p className="text-small text-secondary">
            Walked {minutesWords(Math.round(p.walkedSeconds / 60))}
            {p.distanceM != null ? `, ${(p.distanceM / 1609.34).toFixed(1)} miles` : ''}
          </p>
        ) : null}
      </PageHead>
      {p.breakdown ? <PayBreakdownView b={p.breakdown} locked title="How the pay was set" /> : null}
      <Card>
        <Receipt label="What you get for this walk">
          {p.lines.map((l, i) => (
            <PriceLine
              key={`l${i}`}
              label={KIND_WORDS[l.kind] ?? l.kind}
              note={
                l.status === 'paid'
                  ? 'Paid'
                  : l.status === 'failed'
                    ? 'Payout failed, we are on it'
                    : 'Pending payout'
              }
              cents={l.payCents}
            />
          ))}
          {p.deductions.map((d, i) =>
            d.waived ? (
              <PriceLine
                key={`d${i}`}
                label={`${REASON_WORDS[d.reason] ?? 'Deduction'}, waived`}
                note={d.waivedReason ?? 'Taken off'}
                cents={0}
              />
            ) : (
              <PriceLine
                key={`d${i}`}
                label={REASON_WORDS[d.reason] ?? 'Deduction'}
                cents={d.amountCents}
                variant="discount"
              />
            ),
          )}
          <PriceLine label="Total" cents={p.totalCents} variant="total" />
        </Receipt>
      </Card>
      {p.overrideCents ? (
        <Badge tone="accent">The Oakwood team set the pay on this walk.</Badge>
      ) : null}
    </>
  )
}
