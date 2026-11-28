import type { ReactNode } from 'react'
import { formatCents } from '@opc/core'
import { Card, buttonClasses, cx } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { METRIC_RANGES, loadMyMetrics, type MetricRange } from '@/lib/walkerMetrics'
import { PageHead, StatTile } from '@/components/walker/WalkerParts'

export const metadata = { title: 'My numbers' }

const pct = (v: number | null) => (v == null ? 'None yet' : `${v}%`)
const n = (v: number) => new Intl.NumberFormat('en-US').format(v)

/** WP-6.4 walker metrics: volume, reliability, quality, GPS integrity and earnings, for a week, a month or all time. */
export default async function MetricsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const { range: raw } = await searchParams
  const range: MetricRange = raw === 'month' || raw === 'all' ? raw : 'week'
  const m = await loadMyMetrics(s.userId, range, cfg)
  return (
    <>
      <PageHead title="My numbers" lead="How your walks are going. Only you and the Oakwood team see these." />
      <nav aria-label="Time range" className="flex flex-wrap gap-sm">
        {METRIC_RANGES.map((r) => (
          <a key={r.key} href={`/walker/metrics?range=${r.key}`} aria-current={r.key === range ? 'page' : undefined} className={buttonClasses(r.key === range ? 'primary' : 'secondary')}>
            {r.label}
          </a>
        ))}
      </nav>
      {!m ? (
        <p className="text-body text-secondary">We could not load your numbers just now. Try again in a minute.</p>
      ) : (
        <>
          <Section title="Walks">
            <StatTile label="Walks" value={n(m.volume.walks)} />
            <StatTile label="Dog visits" value={n(m.volume.dog_visits)} note={`${n(m.volume.dogs_cared_for)} different dogs`} />
            <StatTile label="Miles walked" value={m.volume.miles.toFixed(1)} />
            <StatTile label="Hours out" value={m.volume.hours.toFixed(1)} />
          </Section>
          <Section title="Reliability">
            <StatTile label="On time" value={pct(m.reliability.on_time_pct)} note={`${m.reliability.on_time} of ${m.reliability.arrivals} arrivals within 5 minutes`} />
            <StatTile label="Walks you released" value={n(m.reliability.cancellations)} />
            <StatTile label="Missed walks" value={n(m.reliability.no_shows)} />
            <StatTile label="Strikes" value={n(m.reliability.strikes)} />
          </Section>
          <Section title="What owners say">
            <StatTile label="Average rating" value={m.quality.avg_rating == null ? 'None yet' : m.quality.avg_rating.toFixed(2)} note={`${m.quality.ratings} ratings`} />
            <StatTile label="Said most" value={m.quality.top_tags.length ? m.quality.top_tags.join(', ') : 'None yet'} />
          </Section>
          <Section title="Tracking">
            <StatTile label="Full GPS" value={pct(m.integrity.gps_complete_pct)} note={`${m.integrity.gps_complete} walks with no gaps`} />
            <StatTile label="Arrivals marked by hand" value={n(m.integrity.manual_arrivals)} />
            <StatTile label="Walks under 80% of the time" value={n(m.integrity.short_walks)} />
          </Section>
          <Section title="Pay">
            <StatTile label="Earned" value={formatCents(m.earnings.earned_cents)} note={m.earnings.deduction_cents ? `${formatCents(m.earnings.deduction_cents)} in deductions` : undefined} />
            <StatTile label="Per hour" value={m.earnings.per_hour_cents == null ? 'None yet' : formatCents(m.earnings.per_hour_cents)} note="Counting the time to and from" />
            <StatTile label="Per walk" value={m.earnings.per_shift_cents == null ? 'None yet' : formatCents(m.earnings.per_shift_cents)} />
            {m.tenure.days != null ? <StatTile label="With Oakwood" value={`${n(m.tenure.days)} days`} /> : null}
          </Section>
        </>
      )}
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card as="section" aria-label={title} variant="flat" className={cx('flex flex-col gap-sm')}>
      <h2 className="text-heading">{title}</h2>
      <div className="grid grid-cols-2 gap-sm md:grid-cols-4">{children}</div>
    </Card>
  )
}
