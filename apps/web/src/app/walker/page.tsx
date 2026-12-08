import { CalendarDays, ClipboardList } from 'lucide-react'
import { Banner, Card, EmptyState, ProgressBar, buttonClasses } from '@opc/ui'
import { formatCents, localDate, weekStartMonday } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withUser } from '@/lib/db'
import { onboardingChecklist, readActiveHolds, readMyShifts, readStanding, readStatus } from '@/lib/walker'
import { readBoard } from '@/lib/walkerBoard'
import { readEarnings } from '@/lib/walkerEarnings'
import { SERVICE_WORDS, clock, localDay, untilWords, when } from '@/lib/walkerFormat'
import { Checklist, PageHead, ShiftCard, StatTile } from '@/components/walker/WalkerParts'
import { routeSummary } from '@/components/schedule/RoutePlan'
import { loadDayRoute } from '@/server/dayRoute'

export const metadata = { title: 'Today' }

/** W-02: walks starting within this long get a heads-up banner. */
const SOON_MS = 6 * 3_600_000

/** W-02 Today, or W-01 onboarding until the required steps are done. */
export default async function WalkerToday({ searchParams }: { searchParams: Promise<{ signed?: string }> }) {
  const s = await requireRole('walker')
  const { signed } = await searchParams
  const cfg = await getConfig()
  const now = new Date()
  const data = await withUser(s.userId, async (c) => {
    const status = await readStatus(c, s.userId, cfg)
    if (!status) return null
    const list = onboardingChecklist(status)
    if (!list.complete) return { kind: 'onboarding', status, list } as const
    const upcoming = await readMyShifts(c, s.userId, 'upcoming', 20)
    const board = await readBoard(c, cfg, now)
    const week = await readEarnings(c, s.userId, weekStartMonday(localDate(now, cfg.timezone)), now, cfg)
    const standing = await readStanding(c, s.userId, cfg, now, status.status === 'deactivated')
    const holds = await readActiveHolds(c, now)
    return { kind: 'today', status, list, upcoming, board, week, standing, holds } as const
  })
  if (!data) return <PageHead title="Welcome" lead="We could not find your walker profile. Contact the Oakwood team and we will sort it out." />
  const { status, list } = data
  const route = data.kind === 'today' && data.upcoming.some((u) => localDay(u.start) === localDay(now)) ? await loadDayRoute(s.userId, localDay(now), cfg.timezone) : null
  const nextLeg = route?.plan.legs.find((l) => l.leaveBy > now && route.visits.find((v) => v.id === l.toId)?.state === 'claimed')
  const hello = `Hi${status.firstName ? `, ${status.firstName}` : ''}`

  if (data.kind === 'onboarding')
    return (
      <>
        <PageHead title={hello} lead="A few steps before you can take walks." />
        {signed ? <Banner tone="success">Agreement signed. Thank you.</Banner> : null}
        <ProgressBar label="Getting started" value={list.items.filter((i) => i.required && i.done).length} max={list.items.filter((i) => i.required).length} valueText={`${list.items.filter((i) => i.required && i.done).length} of ${list.items.filter((i) => i.required).length} done`} />
        <Checklist items={list.items} />
      </>
    )

  const { upcoming, board, week, standing, holds } = data
  // The business owner walking their own clients: no walker pay, strikes or board to claim from.
  const owner = s.role === 'admin'
  const today = upcoming.filter((u) => localDay(u.start) === localDay(now))
  const next = upcoming[0]
  return (
    <>
      <PageHead title={hello} lead={today.length ? `You have ${today.length} ${today.length === 1 ? 'walk' : 'walks'} today.` : 'No walks on your list today.'} />
      {signed ? <Banner tone="success">Agreement signed. Thank you.</Banner> : null}
      {status.status === 'deactivated' ? (
        <Banner tone="error" title="Your account is paused">
          You reached {standing.summary.threshold} strikes in {standing.summary.windowDays} days. Your walks went back to the board. The Oakwood team will be in touch.
        </Banner>
      ) : null}
      {holds.map((h) => (
        <Banner key={h.id} tone="warning" title="Weather hold">
          Walks from {when(h.startsAt, now)} to {when(h.endsAt, now)} are on hold. Releasing one in that time is free.
        </Banner>
      ))}
      {upcoming
        .filter((u) => u.state === 'claimed' && u.start.getTime() - now.getTime() < SOON_MS && u.start > now)
        .map((u) => (
          <Banner key={u.id} tone="warning" title={`Starts ${untilWords(u.start, now)}`}>
            {SERVICE_WORDS[u.serviceCode] ?? u.serviceName} at {clock(u.start)}. <a href={`/walker/shifts/${u.id}`} className="underline underline-offset-4">Open the walk</a>
          </Banner>
        ))}
      {status.paused ? <Banner tone="info">You are taking a break from new walks. Switch it off in Availability when you are ready.</Banner> : null}

      <section aria-labelledby="next-h" className="flex flex-col gap-sm">
        <h2 id="next-h" className="text-heading">
          Next up
        </h2>
        {next ? (
          <Card className="flex flex-col gap-sm">
            <p className="text-heading">{SERVICE_WORDS[next.serviceCode] ?? next.serviceName}</p>
            <p className="text-body">
              {when(next.start, now)} <span className="text-secondary">({untilWords(next.start, now)})</span>
            </p>
            <p className="text-small text-secondary">
              {next.dogNames.join(' and ') || `${next.dogCount} ${next.dogCount === 1 ? 'dog' : 'dogs'}`}
              {next.payCents != null && !owner ? `, ${formatCents(next.payCents)}` : ''}
            </p>
            <a href={`/walker/shifts/${next.id}`} className={buttonClasses('primary', 'lg')}>
              Open walk details
            </a>
          </Card>
        ) : (
          <EmptyState
            icon={ClipboardList}
            title="Nothing booked yet"
            body={
              owner
                ? 'When a client books, the walk lands here and on your route, and we send you a text.'
                : board.length
                  ? `${board.length} open ${board.length === 1 ? 'walk is' : 'walks are'} on the board.`
                  : 'The board is quiet right now. We will let you know when walks open up.'
            }
            action={
              owner ? (
                <a href="/walker/availability" className={buttonClasses('secondary', 'lg')}>
                  Check your hours
                </a>
              ) : (
                <a href="/walker/board" className={buttonClasses('primary', 'lg')}>
                  See the open board
                </a>
              )
            }
          />
        )}
      </section>

      {route && route.visits.length ? (
        <Card as="section" aria-labelledby="route-h" className="flex flex-col gap-sm">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <h2 id="route-h" className="text-heading">
              Today on the road
            </h2>
            <a href="/walker/route" className="text-body underline underline-offset-4">
              See the route
            </a>
          </div>
          <p className="text-body">{routeSummary(route)}.</p>
          {nextLeg ? (
            <p className="text-body">
              Leave {nextLeg.from === 'home' ? 'home ' : ''}by <span className="font-bold">{clock(nextLeg.leaveBy)}</span>
              {nextLeg.mode === 'drive' ? ` (${nextLeg.minutes} min drive)` : ''}.
            </p>
          ) : null}
          {route.plan.lateCount ? <p className="text-small font-semibold text-danger">Some visits are too close together to make on time. Open the route to see which.</p> : null}
          {!route.base ? (
            <p className="text-small text-secondary">
              <a href="/walker/route#home-base" className="underline underline-offset-4">
                Set your home base
              </a>{' '}
              to see when to leave home.
            </p>
          ) : null}
          {route.mapsUrl ? (
            <a href={route.mapsUrl} target="_blank" rel="noopener noreferrer" className={buttonClasses('secondary', 'md')}>
              Open the day in Google Maps
            </a>
          ) : null}
        </Card>
      ) : null}

      {today.length > 1 ? (
        <section aria-labelledby="today-h" className="flex flex-col gap-sm">
          <h2 id="today-h" className="text-heading">
            Today
          </h2>
          <ul className="flex flex-col gap-sm">
            {today.map((t) => (
              <li key={t.id}>
                <a
                  href={`/walker/shifts/${t.id}`}
                  className="flex min-h-tap-lg items-center gap-md rounded-card border border-default bg-surface px-md py-sm hover:bg-accent-tint"
                >
                  <span className="w-1/4 shrink-0 whitespace-nowrap text-body tabular-nums">{clock(t.start)}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-body">{SERVICE_WORDS[t.serviceCode] ?? t.serviceName}</span>
                    <span className="truncate text-small text-secondary">{t.dogNames.join(', ')}</span>
                  </span>
                  <span aria-hidden="true" className="text-secondary">
                    ›
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {board.length && !status.claimBlock ? (
        <section aria-labelledby="near-h" className="flex flex-col gap-sm">
          <div className="flex items-center justify-between gap-sm">
            <h2 id="near-h" className="text-heading">
              {owner ? 'Walks with no one on them' : 'Open walks near you'}
            </h2>
            <a href="/walker/board?sort=distance" className="text-body underline underline-offset-4">
              See all {board.length}
            </a>
          </div>
          {owner ? <p className="text-small text-secondary">Booked by clients but not on your list. Take them so they happen.</p> : null}
          <ul className="flex flex-col gap-md">
            {[...board]
              .sort((a, b) => (a.distanceMiles ?? 99) - (b.distanceMiles ?? 99) || a.start.getTime() - b.start.getTime())
              .slice(0, 3)
              .map((r) => (
                <ShiftCard key={r.id} shift={r} now={now} canClaim owner={owner} />
              ))}
          </ul>
        </section>
      ) : null}

      {owner ? (
        <section aria-label="This week" className="grid grid-cols-2 gap-sm md:grid-cols-3">
          <StatTile label="Walked this week" value={week.walks} note={week.walks === 1 ? 'walk' : 'walks'} />
          <StatTile label="Booked ahead" value={upcoming.length >= 20 ? "20+" : upcoming.length} note={<a href="/walker/shifts" className="underline underline-offset-4">See your walks</a>} />
        </section>
      ) : (
        <section aria-label="This week" className="grid grid-cols-2 gap-sm md:grid-cols-3">
          <StatTile label="This week so far" value={formatCents(week.netCents)} note={`${week.walks} ${week.walks === 1 ? 'walk' : 'walks'}`} />
          <StatTile label="Open walks" value={board.length} note={<a href="/walker/board" className="underline underline-offset-4">Open the board</a>} />
          <StatTile
            label="Strikes"
            value={`${standing.summary.active} of ${standing.summary.threshold}`}
            note={<a href="/walker/standing" className="underline underline-offset-4">See your standing</a>}
          />
        </section>
      )}
      {!status.availabilityCount ? (
        <EmptyState
          icon={CalendarDays}
          title="Set your weekly hours"
          body="Clients can only book the times you mark as free. Add your hours so walks fit your day."
          action={
            <a href="/walker/availability" className={buttonClasses('secondary', 'lg')}>
              Set availability
            </a>
          }
        />
      ) : null}
    </>
  )
}
