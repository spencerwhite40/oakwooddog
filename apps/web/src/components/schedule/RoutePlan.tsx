import { Car, Footprints, House, MapPin, Navigation, TriangleAlert } from 'lucide-react'
import { Badge, Card, Icon, buttonClasses, cx } from '@opc/ui'
import type { DayRoute } from '@/server/dayRoute'

/**
 * A walker's day as a route: leave home, drive (or walk) to each visit, and back. Server-safe, no hooks.
 * `visitHref` makes each stop a link (the walker's shift page, or the admin's).
 */

const TZ = 'America/New_York'
const clock = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(d)
const SERVICE: Record<string, string> = { walk30: '30-minute walk', walk60: '60-minute walk', checkin15: '15-minute check-in', dropin30: 'Drop-in visit', overnight: 'Overnight stay' }
const mins = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`)

export function routeSummary(r: DayRoute): string {
  const n = r.visits.length
  if (!n) return 'Nothing booked'
  const parts = [`${n} ${n === 1 ? 'visit' : 'visits'}`]
  if (r.plan.totalDriveMin) parts.push(`${mins(r.plan.totalDriveMin)} on the road`, `${r.plan.totalMiles} mi`)
  return parts.join(', ')
}

function Leg({ minutes, miles, mode, leaveBy, late, slackMin, fromHome }: { minutes: number; miles: number; mode: 'same' | 'walk' | 'drive'; leaveBy: Date; late: boolean; slackMin: number; fromHome: boolean }) {
  const what = mode === 'same' ? 'Same address' : mode === 'walk' ? `${minutes} min walk next door` : `${minutes} min drive, ${miles} mi`
  return (
    <div className="flex items-start gap-sm py-xs pl-xs text-small text-secondary">
      <Icon icon={mode === 'drive' ? Car : Footprints} className="mt-[2px] shrink-0" />
      <span className="flex flex-col">
        <span>{what}</span>
        {mode === 'same' ? null : (
          <span className={cx(late ? 'font-semibold text-danger' : fromHome ? 'text-primary' : undefined)}>
            {late ? `Too tight: you would arrive about ${Math.max(1, -slackMin - 5)} min late` : !fromHome && slackMin <= 0 ? 'Go straight there' : `Leave ${fromHome ? 'home ' : ''}by ${clock(leaveBy)}`}
            {!late && !fromHome && slackMin >= 15 ? ` (${mins(slackMin)} free before that)` : ''}
          </span>
        )}
      </span>
    </div>
  )
}

export function RoutePlan({ route, visitHref, title = 'Your route', showTitle = true }: { route: DayRoute; visitHref?: (id: string) => string; title?: string; showTitle?: boolean }) {
  const { plan, visits } = route
  const byId = new Map(visits.map((v) => [v.id, v]))
  return (
    <Card as="section" aria-label={title} className="flex flex-col gap-md">
      {showTitle ? (
        <div className="flex flex-wrap items-start justify-between gap-sm">
          <div className="flex flex-col">
            <h2 className="text-heading">{title}</h2>
            <p className="text-small text-secondary">{routeSummary(route)}</p>
          </div>
          {route.mapsUrl ? (
            <a href={route.mapsUrl} target="_blank" rel="noopener noreferrer" className={buttonClasses('secondary', 'md')}>
              <Icon icon={Navigation} /> Open in Google Maps
            </a>
          ) : null}
        </div>
      ) : null}

      {plan.lateCount ? (
        <p className="flex items-start gap-sm rounded-card bg-danger-tint px-md py-sm text-small">
          <Icon icon={TriangleAlert} className="mt-[2px] shrink-0 text-danger" />
          {plan.lateCount === 1 ? 'One visit is' : `${plan.lateCount} visits are`} too close to the one before to make on time. Move one, or let the owner know you may be a few minutes late.
        </p>
      ) : null}

      <ol className="flex flex-col">
        {route.base ? (
          <li className="flex items-center gap-sm py-xs text-small text-secondary">
            <Icon icon={House} className="shrink-0" />
            Start from home{route.baseLabel ? `, ${route.baseLabel}` : ''}
          </li>
        ) : null}
        {plan.legs.map((l, i) => {
          const v = byId.get(l.toId)!
          const stop = (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex flex-wrap items-center gap-xs">
                <span className="text-body font-semibold tabular-nums">
                  {clock(v.start)} to {clock(v.end)}
                </span>
                {v.state === 'complete' ? <Badge tone="success">Done</Badge> : ['arrived', 'walking', 'dropping_off'].includes(v.state) ? <Badge tone="accent">Now</Badge> : null}
              </span>
              <span className="text-body">
                {SERVICE[v.serviceCode] ?? v.serviceName}
                {v.dogNames.length ? ` with ${v.dogNames.join(' and ')}` : ''}
              </span>
              <span className="flex items-center gap-xs truncate text-small text-secondary">
                <Icon icon={MapPin} className="shrink-0" />
                {v.address ?? 'No address on file'}
                {v.ownerName ? ` (${v.ownerName})` : ''}
              </span>
            </span>
          )
          return (
            <li key={l.toId} className="flex flex-col">
              {(route.base || i > 0) && v.home ? <Leg {...l} fromHome={l.from === 'home'} /> : null}
              {visitHref ? (
                <a href={visitHref(v.id)} className="flex items-center gap-sm rounded-card border border-default bg-surface px-md py-sm hover:bg-accent-tint">
                  {stop}
                  <span aria-hidden="true" className="text-secondary">
                    ›
                  </span>
                </a>
              ) : (
                <div className="rounded-card border border-default bg-surface px-md py-sm">{stop}</div>
              )}
            </li>
          )
        })}
        {plan.returnLeg && plan.homeBy ? (
          <li className="flex items-center gap-sm py-xs pl-xs text-small text-secondary">
            <Icon icon={House} className="shrink-0" />
            {plan.returnLeg.minutes} min back home. Home by {clock(plan.homeBy)}.
          </li>
        ) : null}
      </ol>

      <p className="text-small text-secondary">
        {route.source === 'road' ? 'Drive times are from road maps, plus 3 minutes to park and reach the door.' : 'Drive times are estimates from the distance between homes, plus 3 minutes to park and reach the door.'}
        {route.unlocated ? ` ${route.unlocated} ${route.unlocated === 1 ? 'visit has' : 'visits have'} no map location yet, so the drive there is not counted.` : ''}
        {!route.base ? ' Set your home base to see when to leave home.' : ''}
      </p>
    </Card>
  )
}
