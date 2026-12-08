import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Badge, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadHolds } from '@/server/weatherHolds'
import { nyDateTime } from '@/components/admin/DataTable'
import { LiftHoldButton, WeatherHoldForm } from '@/components/admin/ops/WeatherForms'

export const metadata: Metadata = { title: 'Weather holds', robots: { index: false } }

/** D-04 weather holds: declare by date range and area, see the walks each hold cancelled, lift one early. */
export default async function WeatherPage() {
  const s = await requireAdmin()
  const holds = await loadHolds(s.userId)
  const solo = (await getConfig()).solo.enabled
  return (
    <>
      <h1 className="font-serif text-title">Weather holds</h1>
      <WeatherHoldForm solo={solo} />
      <section aria-labelledby="holds-heading" className="flex flex-col gap-md">
        <h2 id="holds-heading" className="text-heading">
          Holds in the last 30 days
        </h2>
        {holds.length === 0 ? (
          <p className="text-body text-secondary">No holds. Clear skies.</p>
        ) : null}
        {holds.map((h) => (
          <Card
            as="article"
            key={h.id}
            aria-labelledby={`hold-${h.id}`}
            className="flex flex-col gap-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <h3 id={`hold-${h.id}`} className="font-sans text-body font-bold">
                {nyDateTime(h.startsAt)} to {nyDateTime(h.endsAt)}
              </h3>
              <div className="flex items-center gap-sm">
                <Badge tone={h.active ? 'warning' : 'neutral'}>
                  {h.active ? 'Active' : h.liftedAt ? 'Lifted' : 'Ended'}
                </Badge>
                {h.active ? <LiftHoldButton holdId={h.id} /> : null}
              </div>
            </div>
            <p className="text-small">
              {h.reason}. {h.zips ? `ZIP codes ${h.zips.join(', ')}.` : 'The whole area.'} Declared{' '}
              {nyDateTime(h.createdAt)}
              {h.createdBy ? ` by ${h.createdBy}` : ''}.
            </p>
            {h.liftedAt ? (
              <p className="text-small">
                Lifted {nyDateTime(h.liftedAt)}. {h.liftReason}
              </p>
            ) : null}
            <p className="text-small">
              {h.cancelled} walk{h.cancelled === 1 ? '' : 's'} cancelled,{' '}
              {formatCents(h.creditedCents)} credited. Owners chose: {h.choices.credit} kept credit,{' '}
              {h.choices.refund} refund, {h.choices.reschedule} new time. The rest keep the credit.
            </p>
            {h.walks.length ? (
              <details>
                <summary className="min-h-tap cursor-pointer text-small underline underline-offset-4">
                  Affected walks
                </summary>
                <ul className="mt-xs flex flex-col gap-xs text-small">
                  {h.walks.map((w) => (
                    <li key={w.shiftId}>
                      {nyDateTime(w.start)}: {w.service} for {w.dogs}, {w.owner ?? 'owner'}
                      {w.zip ? ` (${w.zip})` : ''}.
                      {solo ? '' : w.walker ? ` Walker ${w.walker}.` : ' No walker.'}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </Card>
        ))}
      </section>
    </>
  )
}
