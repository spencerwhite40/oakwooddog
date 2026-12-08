import { CalendarClock } from 'lucide-react'
import { Badge, Card, EmptyState, buttonClasses, cx } from '@opc/ui'
import { formatCents } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { MY_SHIFT_TABS, loadMyShifts, type MyShiftTab } from '@/lib/walker'
import { SERVICE_WORDS, clock, dayWords, localDay, untilWords } from '@/lib/walkerFormat'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'My shifts' }

const TAB_WORDS: Record<MyShiftTab, string> = { upcoming: 'Upcoming', completed: 'Completed', cancelled: 'Cancelled' }
const STATE_WORDS: Record<string, string> = {
  claimed: 'Yours',
  arrived: 'Arrived',
  walking: 'Walking',
  dropping_off: 'Dropping off',
  complete: 'Done',
  cancelled: 'Cancelled',
  no_show: 'Missed',
}

/** W-05 my shifts, with tabs for upcoming, completed and cancelled. Release is on each walk's detail page. */
export default async function MyShiftsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const s = await requireRole('walker')
  const { tab: raw } = await searchParams
  const tab: MyShiftTab = (MY_SHIFT_TABS as readonly string[]).includes(raw ?? '') ? (raw as MyShiftTab) : 'upcoming'
  const rows = await loadMyShifts(s.userId, tab)
  // The business owner walking their own clients sees the walks, not walker pay.
  const owner = s.role === 'admin'
  const now = new Date()
  // W-05: cards grouped by local day, in the list's own order.
  const groups: [string, typeof rows][] = []
  for (const r of rows) {
    const k = localDay(r.start)
    const last = groups.at(-1)
    if (last && last[0] === k) last[1].push(r)
    else groups.push([k, [r]])
  }
  return (
    <>
      <PageHead title={owner ? 'My walks' : 'My shifts'} />
      <nav aria-label="Shift lists">
        <ul className="flex gap-xs border-b border-default">
          {MY_SHIFT_TABS.map((t) => (
            <li key={t}>
              <a
                href={`/walker/shifts?tab=${t}`}
                aria-current={t === tab ? 'page' : undefined}
                className={cx('flex min-h-tap items-center px-md text-body', t === tab ? 'border-b-2 border-primary font-bold' : 'text-secondary hover:text-primary')}
              >
                {TAB_WORDS[t]}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {rows.length ? (
        <div className="flex flex-col gap-lg">
          {groups.map(([day, list]) => (
            <section key={day} aria-label={dayWords(list[0]!.start, now)} className="flex flex-col gap-sm">
              <h2 className="text-body font-bold text-secondary">{dayWords(list[0]!.start, now)}</h2>
              <ul className="flex flex-col gap-sm">
                {list.map((r) => (
                  <Card as="li" key={r.id} className="flex items-start gap-md">
                    <span className="w-1/5 shrink-0 whitespace-nowrap pt-xs text-body font-semibold tabular-nums">{clock(r.start)}</span>
                    <div className="flex min-w-0 flex-1 flex-col gap-xs">
                      <a href={`/walker/shifts/${r.id}`} className="text-heading underline-offset-4 hover:underline">
                        {SERVICE_WORDS[r.serviceCode] ?? r.serviceName}
                      </a>
                      <span className="text-small text-secondary">
                        {r.dogNames.join(' and ') || `${r.dogCount} ${r.dogCount === 1 ? 'dog' : 'dogs'}`}
                        {tab === 'upcoming' ? `, ${untilWords(r.start, now)}` : ''}
                      </span>
                      {r.claimSource === 'auto_book' && !owner ? <span className="text-small text-secondary">Auto-booked for you</span> : null}
                      {r.bonusCents && !owner ? <span className="text-small text-secondary">Cancellation pay {formatCents(r.bonusCents)}</span> : null}
                      {tab === 'completed' && !owner ? (
                        <a href={`/walker/earnings/${r.id}`} className="inline-flex min-h-tap items-center self-start text-small underline underline-offset-4">
                          Pay detail
                        </a>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-xs text-right">
                      {/* On the upcoming list every walk is yours; only a walk in progress needs a badge. */}
                      {r.state !== 'claimed' ? (
                        <Badge tone={r.state === 'complete' ? 'success' : r.state === 'no_show' ? 'danger' : r.state === 'cancelled' ? 'neutral' : 'accent'}>{STATE_WORDS[r.state] ?? r.state}</Badge>
                      ) : null}
                      {!owner && r.payCents != null && r.state !== 'cancelled' && r.state !== 'no_show' ? <span className="text-body tabular-nums">{formatCents(r.payCents)}</span> : null}
                    </div>
                  </Card>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={CalendarClock}
          title={tab === 'upcoming' ? 'No upcoming walks' : tab === 'completed' ? 'No completed walks yet' : 'No cancelled walks'}
          body={tab === 'upcoming' ? (owner ? 'When a client books, the walk shows up here.' : 'Claim a walk from the open board and it shows up here.') : undefined}
          action={
            tab === 'upcoming' && !owner ? (
              <a href="/walker/board" className={buttonClasses('primary', 'lg')}>
                See the open board
              </a>
            ) : undefined
          }
        />
      )}
    </>
  )
}
