import { CalendarPlus, Footprints } from 'lucide-react'
import { formatCents, localDate } from '@opc/core'
import { Card, EmptyState, StatusBadge, buttonClasses, cx, focusRing } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { dogList } from '@/lib/format'
import { listWalks } from '@/server/ownerWalks'
import { WalkActions } from '@/components/walks/WalkActions'
import { WalkFilters } from '@/components/walks/WalkFilters'
import { badgeFor, dayAndTime, weekLabel } from '@/components/walks/words'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Walks' }

type SP = { tab?: string; dog?: string; service?: string; status?: string; month?: string; limit?: string }

/** O-06 Walks: Upcoming and Past, grouped by week, with filters, and cancel or reschedule from a card. */
export default async function WalksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requireRole('owner')
  const sp = await searchParams
  const tab = sp.tab === 'past' ? 'past' : 'upcoming'
  const list = await listWalks(s, { ...sp, tab })
  const f = list?.filters
  const filtered = !!(f?.dog || f?.service || f?.status || f?.month)
  const tabLink = (t: 'upcoming' | 'past') => (
    <a
      href={`/app/walks?tab=${t}`}
      role="tab"
      aria-selected={tab === t}
      className={cx('flex min-h-tap items-center border-b-2 px-md text-body', tab === t ? 'border-accent font-bold' : 'border-transparent text-secondary', focusRing)}
    >
      {t === 'upcoming' ? 'Upcoming' : 'Past'}
    </a>
  )
  const more = new URLSearchParams(Object.entries({ ...sp, tab, limit: String((f?.limit ?? 40) + 40) }).filter(([, v]) => v) as [string, string][])
  return (
    <>
      <div className="flex flex-col gap-md sm:flex-row sm:items-center sm:justify-between">
        <h1 className="font-serif text-title">Walks</h1>
        <div className="grid grid-cols-2 gap-sm sm:flex">
          <a href="/app/book" className={buttonClasses('primary')}>
            Book a walk
          </a>
          <a href="/app/walks/calendar" className={buttonClasses('secondary')}>
            <CalendarPlus aria-hidden="true" className="size-icon" /> Calendar
          </a>
        </div>
      </div>
      <div role="tablist" aria-label="Walks" className="flex border-b border-default">
        {tabLink('upcoming')}
        {tabLink('past')}
      </div>
      {list ? (
        // Folded away on a phone until wanted; open whenever a filter is on.
        <details open={filtered} className="group rounded-card border border-default bg-surface px-md">
          <summary className="flex min-h-tap cursor-pointer items-center justify-between text-body font-semibold">
            {filtered ? 'Filters on' : 'Filter walks'}
            <span className="text-small font-normal text-secondary group-open:hidden">Dog, service, status, month</span>
          </summary>
          <div className="pb-md">
            <WalkFilters tab={tab} dogs={list.dogs} months={list.months} value={{ dog: f?.dog, service: f?.service, status: f?.status, month: f?.month }} />
          </div>
        </details>
      ) : null}
      {!list || list.weeks.length === 0 ? (
        <EmptyState
          icon={tab === 'upcoming' ? CalendarPlus : Footprints}
          title={filtered ? 'No walks match these filters' : tab === 'upcoming' ? 'No walks booked yet' : 'No past walks yet'}
          body={filtered ? 'Try clearing a filter.' : tab === 'upcoming' ? 'Book a walk and it shows up here.' : 'Finished and cancelled walks show up here.'}
          action={
            filtered ? (
              <a href={`/app/walks?tab=${tab}`} className={buttonClasses('secondary')}>
                Clear filters
              </a>
            ) : tab === 'upcoming' ? (
              <a href="/app/book" className={buttonClasses('primary')}>
                Book a walk
              </a>
            ) : null
          }
        />
      ) : (
        <div className="flex flex-col gap-lg">
          {list.weeks.map((w) => (
            <section key={w.weekOf} aria-labelledby={`wk-${w.weekOf}`} className="flex flex-col gap-sm">
              <h2 id={`wk-${w.weekOf}`} className="text-label uppercase text-secondary">
                {weekLabel(w.weekOf)}
              </h2>
              <ul className="flex flex-col gap-sm">
                {w.walks.map((x) => {
                  const b = badgeFor(x.state, x.onHold)
                  const dogs = dogList(x.dogNames)
                  const active = ['arrived', 'walking', 'dropping_off'].includes(x.state)
                  return (
                    <li key={x.id}>
                      <Card className="flex flex-col gap-sm">
                        <div className="flex flex-wrap items-center justify-between gap-sm">
                          <a href={active ? `/app/walks/${x.id}/live` : `/app/walks/${x.id}`} className={cx('inline-flex min-h-tap items-center text-body font-bold underline-offset-4 hover:underline', focusRing)}>
                            {dogs}, {dayAndTime(x.start)}
                          </a>
                          <StatusBadge status={b.status} label={b.label} />
                        </div>
                        <p className="text-small text-secondary">
                          {x.serviceName}
                          {x.walker ? `, with ${x.walker.firstName}` : ''}, {formatCents(x.priceCents)}
                        </p>
                        {x.onHold ? (
                          <a href={`/app/walks/${x.id}/hold`} className={buttonClasses('secondary')}>
                            Choose what happens
                          </a>
                        ) : null}
                        {active ? (
                          <a href={`/app/walks/${x.id}/live`} className={buttonClasses('primary')}>
                            Follow the walk
                          </a>
                        ) : null}
                        {x.canChange && x.cancel ? (
                          <WalkActions
                            walk={{ shiftId: x.id, label: dayAndTime(x.start), dogNames: dogs, walkerAssigned: x.state === 'claimed' }}
                            preview={x.cancel}
                            defaultDate={localDate(new Date(x.start), 'America/New_York')}
                          />
                        ) : null}
                        {tab === 'past' && x.state === 'complete' && !x.rated ? (
                          <a href={`/app/walks/${x.id}#rate`} className="min-h-tap text-body underline underline-offset-4">
                            Rate this walk
                          </a>
                        ) : null}
                      </Card>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {list.hasMore ? (
            <a href={`/app/walks?${more.toString()}`} className={buttonClasses('secondary')}>
              Show more walks
            </a>
          ) : null}
        </div>
      )}
    </>
  )
}
