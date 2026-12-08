import { addLocalDays, localDate } from '@opc/core'
import { Card, cx, focusRing } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { PageHead } from '@/components/walker/WalkerParts'
import { RoutePlan } from '@/components/schedule/RoutePlan'
import { HomeBaseForm } from '@/components/schedule/ScheduleForms'
import { loadDayRoute } from '@/server/dayRoute'
import { loadHomeBase } from '@/server/homeBase'

export const metadata = { title: 'Route and drive times' }

const dayLabel = (date: string, today: string) => {
  if (date === today) return 'Today'
  if (date === addLocalDays(today, 1)) return 'Tomorrow'
  if (date === addLocalDays(today, -1)) return 'Yesterday'
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)))
}

/** The walker's day on the road: visits in order, the drive between homes, and when to leave. */
export default async function RoutePage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const today = localDate(new Date(), cfg.timezone)
  const { date: asked } = await searchParams
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : today
  const [route, base] = await Promise.all([loadDayRoute(s.userId, date, cfg.timezone), loadHomeBase(s.userId)])
  const days = [-1, 0, 1, 2, 3, 4, 5, 6].map((n) => addLocalDays(today, n))
  return (
    <>
      <PageHead title="Route and drive times" lead="Your visits in order, the drive between homes, and when to leave so you are never late." />
      <nav aria-label="Pick a day" className="-mx-xs flex gap-xs overflow-x-auto px-xs pb-xs">
        {days.map((d) => (
          <a
            key={d}
            href={d === today ? '/walker/route' : `/walker/route?date=${d}`}
            aria-current={d === date ? 'date' : undefined}
            className={cx(
              'inline-flex min-h-tap shrink-0 items-center whitespace-nowrap rounded-control border px-md text-small',
              d === date ? 'border-2 border-primary bg-accent-tint font-bold text-primary' : 'border-control bg-surface hover:bg-accent-tint',
              focusRing,
            )}
          >
            {dayLabel(d, today)}
          </a>
        ))}
      </nav>
      {route.visits.length ? (
        <RoutePlan route={route} title={`${dayLabel(date, today)}'s route`} visitHref={(id) => `/walker/shifts/${id}`} />
      ) : (
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">Nothing booked {dayLabel(date, today).toLowerCase() === 'today' ? 'today' : `on ${dayLabel(date, today)}`}</h2>
          <p className="text-body text-secondary">When visits are booked for this day, they show here in order with the drive between each.</p>
        </Card>
      )}
      <Card as="section" aria-labelledby="base-h" className="flex flex-col gap-sm">
        <h2 id="base-h" className="text-heading">
          Your home base
        </h2>
        <p className="text-small text-secondary">
          Booking uses it to keep new visits within reach of you, and this page uses it for when to leave home. Only you and the Oakwood team see it.
        </p>
        <HomeBaseForm current={base.label ?? (base.home ? 'Set' : null)} />
      </Card>
    </>
  )
}
