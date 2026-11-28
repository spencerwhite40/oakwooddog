import { CircleCheck, TriangleAlert } from 'lucide-react'
import { formatCents, SCORECARD_RULES } from '@opc/core'
import { Badge, Card, Icon } from '@opc/ui'
import type { Scorecard as ScorecardData } from '@/lib/walkerMetrics'

/**
 * WP-6.5 walker scorecard: the automatic flags and the last 28 days of the same metrics the walker sees.
 * Server-safe (no hooks, no functions passed down), so the /admin/walkers pages can drop it in as is.
 */
export function Scorecard({ card }: { card: ScorecardData }) {
  const m = card.last28
  const R = SCORECARD_RULES
  return (
    <div className="flex flex-col gap-md">
      <Card as="section" aria-labelledby={`flags-${card.walkerId}`} className="flex flex-col gap-sm">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <h2 id={`flags-${card.walkerId}`} className="text-heading">
            Flags
          </h2>
          <Badge tone={card.flags.length ? 'warning' : 'success'} icon={card.flags.length ? TriangleAlert : CircleCheck}>
            {card.flags.length ? `${card.flags.length} to look at` : 'None'}
          </Badge>
        </div>
        {card.flags.length ? (
          <ul className="flex flex-col gap-xs">
            {card.flags.map((f) => (
              <li key={f.code} className="flex items-start gap-sm text-body">
                <span className="pt-xs text-warning">
                  <Icon icon={TriangleAlert} />
                </span>
                <span>
                  <strong>{f.label}.</strong> {f.detail}.
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-secondary">Nothing tripped on the recent walks.</p>
        )}
        <p className="text-caption text-secondary">
          Rules: average rating under {R.minAvgRating.toFixed(1)} over the last {R.ratingWindow} rated walks; {R.cancellationsIn14Days} releases in 14 days; manual
          arrivals on over {Math.round(R.maxManualArrivalShare * 100)}% of the last {R.recentWindow} walks; any of the last {R.shortWalkWindow} walks under 80% of
          its time; full GPS on under {Math.round(R.minGpsCompleteShare * 100)}% of the last {R.recentWindow} walks.
        </p>
      </Card>
      {m ? (
        <Card as="section" aria-labelledby={`m28-${card.walkerId}`} className="flex flex-col gap-sm">
          <h2 id={`m28-${card.walkerId}`} className="text-heading">
            Last 28 days
          </h2>
          <dl className="grid grid-cols-2 gap-sm md:grid-cols-4">
            <Fig label="Walks" value={String(m.volume.walks)} note={`${m.volume.miles.toFixed(1)} miles`} />
            <Fig label="On time" value={m.reliability.on_time_pct == null ? 'None yet' : `${m.reliability.on_time_pct}%`} note={`${m.reliability.on_time} of ${m.reliability.arrivals}`} />
            <Fig label="Completion" value={completion(m.volume.walks, m.reliability.cancellations, m.reliability.no_shows)} note={`${m.reliability.cancellations} released, ${m.reliability.no_shows} missed`} />
            <Fig label="Strikes" value={String(m.reliability.strikes)} />
            <Fig label="Average rating" value={m.quality.avg_rating == null ? 'None yet' : m.quality.avg_rating.toFixed(2)} note={`${m.quality.ratings} ratings`} />
            <Fig label="Full GPS" value={m.integrity.gps_complete_pct == null ? 'None yet' : `${m.integrity.gps_complete_pct}%`} />
            <Fig label="Manual arrivals" value={String(m.integrity.manual_arrivals)} note={`${m.integrity.short_walks} short walks`} />
            <Fig label="Earned" value={formatCents(m.earnings.earned_cents)} note={m.earnings.per_hour_cents == null ? undefined : `${formatCents(m.earnings.per_hour_cents)} an hour`} />
          </dl>
        </Card>
      ) : null}
    </div>
  )
}

/** Walks finished out of walks taken on (finished, released and missed). */
function completion(done: number, released: number, missed: number) {
  const all = done + released + missed
  return all === 0 ? 'None yet' : `${Math.round((100 * done) / all)}%`
}

function Fig({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-xs">
      <dt className="text-small text-secondary">{label}</dt>
      <dd className="font-serif text-heading tabular-nums">{value}</dd>
      {note ? <dd className="text-caption text-secondary">{note}</dd> : null}
    </div>
  )
}
