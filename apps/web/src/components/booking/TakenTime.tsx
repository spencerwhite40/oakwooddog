'use client'

import { useEffect, useState } from 'react'
import { BellRing, CalendarClock, Check, X } from 'lucide-react'
import { Banner, Button, Icon, Skeleton, cx, focusRing } from '@opc/ui'
import { alternativesAction, joinWaitlistAction, leaveWaitlistAction } from '@/app/app/book/actions'
import type { Alternatives, Option, WaitlistEntry } from '@/server/waitlist'

const FLEX: { value: 0 | 30 | 60 | 120; label: string }[] = [
  { value: 0, label: 'Exactly then' },
  { value: 30, label: 'Within 30 min' },
  { value: 60, label: 'Within an hour' },
  { value: 120, label: 'Within 2 hours' },
]

function Chip({ o, showDay, onPick }: { o: Option; showDay?: boolean; onPick: (o: Option) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(o)}
      className={cx('flex min-h-tap flex-col items-center justify-center rounded-control border border-control bg-surface px-md py-xs text-body font-semibold text-primary hover:bg-accent-tint', focusRing)}
    >
      {showDay ? <span className="text-small font-normal text-secondary">{o.dayLabel}</span> : null}
      {o.label}
      {o.bestFit ? <span className="text-small font-normal text-success">Best fit</span> : null}
    </button>
  )
}

/**
 * Shown under the times when a taken one is tapped: the nearest open times that day, the same time on
 * other days, and a waitlist for the exact time. One tap books the suggestion into the form.
 */
export function TakenTime({
  service,
  dogIds,
  wanted,
  wantedLabel,
  dayLabel,
  canWait,
  onPick,
  onClose,
  onJoined,
}: {
  service: string
  dogIds: string[]
  /** ISO start of the taken time. */
  wanted: string
  wantedLabel: string
  dayLabel: string
  /** False when the time is closed for everyone (a closed day, or too soon): no waitlist then. */
  canWait: boolean
  onPick: (o: Option) => void
  onClose: () => void
  onJoined: () => void
}) {
  const [alts, setAlts] = useState<Alternatives | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flex, setFlex] = useState<0 | 30 | 60 | 120>(0)
  const [joining, setJoining] = useState(false)
  const [joined, setJoined] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setAlts(null)
    setError(null)
    setJoined(null)
    alternativesAction({ service, dogIds, start: wanted }).then((r) => {
      if (!live) return
      if (r.ok) setAlts(r.data)
      else setError(r.message)
    })
    return () => {
      live = false
    }
  }, [service, dogIds, wanted])

  async function join() {
    setJoining(true)
    setError(null)
    const r = await joinWaitlistAction({ service, dogIds, start: wanted, flexMinutes: flex })
    setJoining(false)
    if (!r.ok) return setError(r.message)
    setJoined(r.data.id)
    onJoined()
  }

  async function undo() {
    if (!joined) return
    await leaveWaitlistAction(joined)
    setJoined(null)
    onJoined()
  }

  const nothing = alts && !alts.sameDay.length && !alts.sameTime.length && !alts.nextOpenDay
  return (
    <section aria-live="polite" aria-label={`${wantedLabel} is taken`} className="flex flex-col gap-md rounded-card border border-accent bg-accent-tint p-md">
      <div className="flex items-start justify-between gap-sm">
        <div className="flex flex-col gap-xs">
          <h3 className="text-heading">
            {wantedLabel} on {dayLabel} is taken
          </h3>
          {alts && !nothing ? <p className="text-small text-secondary">Tap a time below to take it instead{canWait ? ', or wait for this one to open' : ''}.</p> : null}
        </div>
        <button type="button" onClick={onClose} aria-label="Close suggestions" className={cx('inline-flex size-tap shrink-0 items-center justify-center rounded-control', focusRing)}>
          <Icon icon={X} />
        </button>
      </div>

      {error ? <Banner tone="error">{error}</Banner> : null}

      {!alts && !error ? (
        <div className="grid grid-cols-3 gap-sm" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-tap rounded-control" />
          ))}
          <span className="sr-only">Finding other times</span>
        </div>
      ) : null}

      {alts?.sameDay.length ? (
        <div className="flex flex-col gap-xs">
          <p className="text-small font-semibold text-secondary">Closest open times on {dayLabel}</p>
          <div className="flex flex-wrap gap-sm">
            {alts.sameDay.map((o) => (
              <Chip key={o.start} o={o} onPick={onPick} />
            ))}
          </div>
        </div>
      ) : null}

      {alts?.sameTime.length ? (
        <div className="flex flex-col gap-xs">
          <p className="text-small font-semibold text-secondary">{wantedLabel} on another day</p>
          <div className="flex flex-wrap gap-sm">
            {alts.sameTime.map((o) => (
              <Chip key={o.start} o={o} showDay onPick={onPick} />
            ))}
          </div>
        </div>
      ) : null}

      {alts?.nextOpenDay ? (
        <div className="flex flex-col gap-xs">
          <p className="text-small font-semibold text-secondary">
            {dayLabel} is fully booked. Next open: {alts.nextOpenDay.dayLabel}
          </p>
          <div className="flex flex-wrap gap-sm">
            {alts.nextOpenDay.options.map((o) => (
              <Chip key={o.start} o={o} onPick={onPick} />
            ))}
          </div>
        </div>
      ) : null}

      {nothing ? <p className="text-small text-secondary">No other times are open in the next two weeks.{canWait ? ' Join the waitlist and we will tell you the moment one opens.' : ''}</p> : null}

      {canWait && alts ? (
        <div className="flex flex-col gap-sm border-t border-accent pt-md">
          {joined || alts.waiting ? (
            <div className="flex flex-col gap-sm">
              <p className="flex items-start gap-xs text-body">
                <Icon icon={Check} className="mt-xs text-success" />
                <span>
                  You are on the waitlist for {wantedLabel} on {dayLabel}. We will text and email you the moment it opens, with a link straight to it.
                </span>
              </p>
              {joined ? (
                <div>
                  <Button variant="ghost" onClick={undo}>
                    Undo
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-xs">
                <p className="flex items-center gap-xs text-body font-semibold">
                  <Icon icon={BellRing} /> Prefer {wantedLabel}? Join the waitlist.
                </p>
                <p className="text-small text-secondary">We check every few minutes and tell you the moment it opens. Nothing is charged until you book.</p>
              </div>
              <div role="radiogroup" aria-label="How flexible are you?" className="flex flex-wrap gap-xs">
                {FLEX.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    role="radio"
                    aria-checked={flex === f.value}
                    onClick={() => setFlex(f.value)}
                    className={cx(
                      'min-h-tap rounded-full border px-md text-small',
                      focusRing,
                      flex === f.value ? 'border-2 border-primary bg-surface font-semibold' : 'border-control bg-surface text-secondary',
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div>
                <Button onClick={join} loading={joining} loadingLabel="Adding you">
                  <span className="inline-flex items-center gap-xs">
                    <Icon icon={BellRing} /> Join the waitlist
                  </span>
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  )
}

/** The owner's live waitlist requests, each removable. */
export function WaitlistList({ entries, onChange, compact = false }: { entries: WaitlistEntry[]; onChange?: () => void; compact?: boolean }) {
  const [gone, setGone] = useState<string[]>([])
  const list = entries.filter((e) => !gone.includes(e.id))
  if (!list.length) return null
  return (
    <section aria-labelledby="wl-h" className={cx('flex flex-col gap-sm', !compact && 'rounded-card border border-default bg-surface p-md')}>
      <h2 id="wl-h" className="flex items-center gap-xs text-heading">
        <Icon icon={CalendarClock} /> Your waitlist
      </h2>
      <ul className="flex flex-col gap-xs">
        {list.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-sm border-t border-default pt-xs">
            <span className="text-body">
              {e.serviceLabel}, {e.dayLabel} at {e.timeLabel}
              {e.flexMinutes ? <span className="text-small text-secondary"> (or within {e.flexMinutes >= 60 ? `${e.flexMinutes / 60} hour${e.flexMinutes > 60 ? 's' : ''}` : `${e.flexMinutes} min`})</span> : null}
              {e.status === 'notified' ? <span className="block text-small text-success">It opened. Book it before someone else does.</span> : null}
            </span>
            <Button
              variant="ghost"
              aria-label={`Leave the waitlist for ${e.dayLabel} at ${e.timeLabel}`}
              onClick={async () => {
                const r = await leaveWaitlistAction(e.id)
                if (r.ok) {
                  setGone((g) => [...g, e.id])
                  onChange?.()
                }
              }}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
