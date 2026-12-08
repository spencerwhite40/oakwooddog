import type { Metadata } from 'next'
import { addLocalDays, formatCents } from '@opc/core'
import { Badge, Button, Card, Select, TextField, buttonClasses, cx } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import {
  freeWalkersByHour,
  loadSchedule,
  loadShiftDrawer,
  SCHEDULE_STATUSES,
  todayLocal,
  type ScheduleShift,
  type ScheduleView,
} from '@/server/adminSchedule'
import { nyDateTime } from '@/components/admin/DataTable'
import { BoostPayForm, SendOfferForm } from '@/components/admin/ops/ScheduleForms'
import { RoutePlan } from '@/components/schedule/RoutePlan'
import { loadDayRoute } from '@/server/dayRoute'
import { waitlistDemand } from '@/server/waitlist'
import { takeWalkAction } from '@/server/adminSolo'

export const metadata: Metadata = { title: 'Schedule', robots: { index: false } }

const STATE_WORDS: Record<string, string> = {
  open: 'Open',
  claimed: 'Claimed',
  arrived: 'Arrived',
  walking: 'Walking',
  dropping_off: 'Dropping off',
  complete: 'Complete',
  cancelled: 'Cancelled',
  no_show: 'No show',
}
const STATE_TONE: Record<string, 'neutral' | 'accent' | 'success' | 'warning' | 'danger'> = {
  open: 'warning',
  claimed: 'accent',
  arrived: 'accent',
  walking: 'accent',
  dropping_off: 'accent',
  complete: 'success',
  cancelled: 'neutral',
  no_show: 'danger',
}
const EVENT_WORDS: Record<string, string> = {
  pay_boosted: 'Pay boosted',
  offer_sent: 'Offer sent',
  claimed: 'Claimed',
  released: 'Released',
  cancelled: 'Cancelled',
}

type Search = {
  view?: string
  date?: string
  walker?: string
  household?: string
  status?: string
  shift?: string
  took?: string
}

const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v)
const isUuid = (v?: string) => !!v && /^[0-9a-f-]{36}$/i.test(v)

function href(base: Search, patch: Partial<Search>) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...base, ...patch })) if (v) p.set(k, v)
  return `/admin/schedule?${p.toString()}`
}

const timeOnly = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  })
const dayHeading = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

function hoursText(h: number) {
  if (h < 0) return 'started'
  if (h < 1) return `in ${Math.max(1, Math.round(h * 60))} min`
  return `in ${h.toFixed(h < 10 ? 1 : 0)} h`
}

/** D-02 schedule: day and week views, filters, the shift list, free walkers per hour and a shift drawer. */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<Search> }) {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const q = await searchParams
  const view: ScheduleView = q.view === 'week' ? 'week' : 'day'
  const date = isDate(q.date) ? q.date! : todayLocal(cfg)
  const status = (SCHEDULE_STATUSES as readonly string[]).includes(q.status ?? '')
    ? q.status
    : undefined
  const base: Search = {
    view,
    date,
    walker: isUuid(q.walker) ? q.walker : undefined,
    household: isUuid(q.household) ? q.household : undefined,
    status,
  }
  const data = await loadSchedule(
    s.userId,
    { view, date, walker: base.walker, household: base.household, status },
    cfg,
  )
  const hours = await freeWalkersByHour(s.userId, date, cfg)
  const drawer = isUuid(q.shift) ? await loadShiftDrawer(s.userId, q.shift!, cfg) : null
  const step = view === 'week' ? 7 : 1
  const attention = data.shifts.filter((x) => x.needsAttention)
  // Day view: each walker's route through the day, with drive times and anything too tight to make.
  const routeWalkers =
    view === 'day'
      ? [
          ...new Map(
            data.shifts
              .filter((x) => x.walkerId && !['cancelled', 'no_show'].includes(x.state))
              .map((x) => [x.walkerId!, x.walker ?? 'Walker']),
          ).entries(),
        ]
      : []
  const routes = await Promise.all(
    routeWalkers.map(async ([id, name]) => ({
      name,
      route: await loadDayRoute(id, date, cfg.timezone),
    })),
  )
  const tight = routes.reduce((n, r) => n + r.route.plan.lateCount, 0)
  const demand = await waitlistDemand()
  const solo = cfg.solo.enabled
  // Solo: you are the walker, so 'claimed' just means the walk is on your list.
  const stateWords = (st: string) =>
    solo && st === 'claimed'
      ? 'On your list'
      : solo && st === 'open'
        ? 'Not on your list'
        : (STATE_WORDS[st] ?? st)

  const byDay = new Map<string, ScheduleShift[]>(data.days.map((d) => [d, []]))
  for (const sh of data.shifts) {
    const d = new Date(sh.start).toLocaleDateString('en-CA', { timeZone: cfg.timezone })
    byDay.get(d)?.push(sh)
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-serif text-title">Schedule</h1>
          <p className="text-body text-secondary">
            {view === 'week' ? `Week of ${dayHeading(data.days[0]!)}` : dayHeading(date)}.{' '}
            {data.shifts.length} walk{data.shifts.length === 1 ? '' : 's'}.
          </p>
        </div>
        <nav
          aria-label="Schedule dates"
          className="flex w-full flex-col gap-xs sm:w-auto sm:flex-row sm:flex-wrap sm:items-center"
        >
          <div className="grid grid-cols-3 gap-xs">
            <a
              className={buttonClasses('secondary')}
              href={href(base, { date: addLocalDays(date, -step), shift: undefined })}
            >
              Earlier
            </a>
            <a
              className={buttonClasses('secondary')}
              href={href(base, { date: todayLocal(cfg), shift: undefined })}
            >
              Today
            </a>
            <a
              className={buttonClasses('secondary')}
              href={href(base, { date: addLocalDays(date, step), shift: undefined })}
            >
              Later
            </a>
          </div>
          <div className="grid grid-cols-2 gap-xs">
            <a
              className={buttonClasses(view === 'day' ? 'primary' : 'secondary')}
              href={href(base, { view: 'day', shift: undefined })}
              aria-current={view === 'day' ? 'page' : undefined}
            >
              Day
            </a>
            <a
              className={buttonClasses(view === 'week' ? 'primary' : 'secondary')}
              href={href(base, { view: 'week', shift: undefined })}
              aria-current={view === 'week' ? 'page' : undefined}
            >
              Week
            </a>
          </div>
          <a
            className="inline-flex min-h-tap items-center text-small underline underline-offset-4"
            href="/admin/calendar#sub-h"
          >
            Sync to my calendar
          </a>
        </nav>
      </div>

      <form
        method="get"
        className="grid grid-cols-2 items-end gap-sm md:flex md:flex-wrap md:gap-md"
      >
        <input type="hidden" name="view" value={view} />
        <TextField id="f-date" name="date" type="date" label="Date" defaultValue={date} />
        {cfg.solo.enabled && data.walkers.length < 2 ? null : (
          <Select
            id="f-walker"
            name="walker"
            label="Walker"
            defaultValue={base.walker ?? ''}
            options={[
              { value: '', label: 'All walkers' },
              ...data.walkers.map((w) => ({ value: w.id, label: w.name })),
            ]}
          />
        )}
        <Select
          id="f-owner"
          name="household"
          label="Owner"
          defaultValue={base.household ?? ''}
          options={[
            { value: '', label: 'All owners' },
            ...data.households.map((h) => ({ value: h.id, label: h.name })),
          ]}
        />
        <Select
          id="f-status"
          name="status"
          label="Status"
          defaultValue={status ?? ''}
          options={[
            { value: '', label: 'Any status' },
            ...SCHEDULE_STATUSES.map((v) => ({ value: v, label: STATE_WORDS[v] ?? v })),
          ]}
        />
        <div className="col-span-2 md:col-span-1">
          <Button type="submit" variant="secondary" className="w-full md:w-auto">
            Show
          </Button>
        </div>
      </form>

      {attention.length ? (
        <p className="rounded-control bg-warning-tint p-sm text-small" role="status">
          {attention.length} {attention.length === 1 ? 'open walk starts' : 'open walks start'}{' '}
          within {cfg.unclaimed.alertHours} hours{' '}
          {cfg.solo.enabled ? 'and not on your list yet' : 'with no walker'}.{' '}
          {attention.length === 1 ? 'It is' : 'They are'} marked below.
        </p>
      ) : null}

      {tight ? (
        <p
          className="rounded-control bg-danger-tint p-sm text-small font-bold text-danger"
          role="status"
        >
          {tight === 1 ? 'One walk is' : `${tight} walks are`} too close to the walk before to make
          on time with the drive. See Routes below.
        </p>
      ) : null}

      <Card as="section" aria-labelledby="free-heading" className="flex flex-col gap-sm">
        <h2 id="free-heading" className="text-heading">
          Bookable walks by hour, {dayHeading(date)}
        </h2>
        <p className="text-small text-secondary">
          How many more 30-minute walks in the middle of Oakwood could still be booked each hour,
          after open walks keep their walkers. 0 is a gap.
        </p>
        <ol className="grid grid-cols-4 gap-xs sm:grid-cols-7 lg:grid-cols-14">
          {hours.map((h) => (
            <li
              key={h.hour}
              className={cx(
                'flex flex-col items-center rounded-control p-xs text-small',
                h.free === 0 ? 'bg-danger-tint' : 'bg-page',
              )}
            >
              <span className="text-secondary">{timeOnly(h.start)}</span>
              <span className={cx('font-bold', h.free === 0 && 'text-danger')}>{h.free}</span>
            </li>
          ))}
        </ol>
      </Card>

      <div className={cx('grid gap-lg', drawer && 'lg:grid-cols-5')}>
        <div className={cx('flex flex-col gap-lg', drawer && 'lg:col-span-3')}>
          {[...byDay].map(([d, list]) => (
            <section key={d} aria-labelledby={`day-${d}`} className="flex flex-col gap-sm">
              <h2 id={`day-${d}`} className="text-heading">
                {dayHeading(d)}{' '}
                <span className="text-small font-normal text-secondary">({list.length})</span>
              </h2>
              {list.length === 0 ? (
                <p className="text-small text-secondary">No walks.</p>
              ) : (
                <ul className="flex flex-col gap-xs">
                  {list.map((sh) => (
                    <li key={sh.id}>
                      <a
                        href={`${href(base, { shift: sh.id })}#walk`}
                        aria-current={drawer?.shift.id === sh.id ? 'true' : undefined}
                        className={cx(
                          'flex min-h-tap flex-wrap items-center gap-sm rounded-control border p-sm text-small',
                          sh.needsAttention
                            ? 'border-danger bg-danger-tint'
                            : 'border-default bg-surface',
                          drawer?.shift.id === sh.id && 'border-2',
                        )}
                      >
                        <span className="font-bold tabular-nums">{timeOnly(sh.start)}</span>
                        <Badge tone={STATE_TONE[sh.state] ?? 'neutral'}>
                          {stateWords(sh.state)}
                        </Badge>
                        <span className="min-w-0 grow basis-full md:basis-0">
                          {sh.service} for {sh.dogs || 'no dogs'}
                          <span className="text-secondary">, {sh.owner ?? 'owner'}</span>
                        </span>
                        {solo ? null : <span>{sh.walker ?? 'No walker'}</span>}
                        {cfg.solo.enabled ? null : (
                          <span className="text-secondary">
                            {formatCents(sh.payCents)} pay, {formatCents(sh.takePerHrCents)}/h take
                          </span>
                        )}
                        {sh.needsAttention ? (
                          <span className="font-bold text-danger">
                            {solo ? 'Starts' : 'Unclaimed, starts'} {hoursText(sh.hoursUntil)}
                          </span>
                        ) : null}
                        {sh.openOffers ? <Badge tone="accent">Offer out</Badge> : null}
                        {sh.overridden ? <Badge tone="neutral">Pay override</Badge> : null}
                        {sh.weatherHold ? <Badge tone="neutral">Weather hold</Badge> : null}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          {routes.length ? (
            <section aria-labelledby="routes-h" className="flex flex-col gap-sm">
              <h2 id="routes-h" className="text-heading">
                Routes
              </h2>
              {routes.map((r) => (
                <RoutePlan
                  key={r.route.walkerId}
                  route={r.route}
                  title={`${r.name}'s route`}
                  visitHref={(id) => `${href(base, { shift: id })}#walk`}
                />
              ))}
            </section>
          ) : null}
          {demand.length ? (
            <section aria-labelledby="demand-h" className="flex flex-col gap-sm">
              <div className="flex flex-col gap-xs">
                <h2 id="demand-h" className="text-heading">
                  Waitlist ({demand.length})
                </h2>
                <p className="text-small text-secondary">
                  Owners waiting for a time that was full. Opening one of these times (more hours, a
                  moved visit) tells them straight away.
                </p>
              </div>
              <ul className="flex flex-col">
                {demand.map((w) => (
                  <li
                    key={w.id}
                    className="flex flex-wrap items-baseline justify-between gap-sm border-t border-default py-sm"
                  >
                    <span className="text-body">
                      <a
                        className="underline underline-offset-4"
                        href={`/admin/customers/${w.householdId}`}
                      >
                        {w.owner}
                      </a>
                      , {w.service}
                    </span>
                    <span className="text-small text-secondary">
                      {w.when}
                      {w.flexMinutes ? `, give or take ${w.flexMinutes} min` : ''}
                      {w.status === 'notified' ? ' · told it opened' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        {drawer ? (
          <aside
            aria-labelledby="drawer-heading"
            id="walk"
            className="order-first scroll-mt-md lg:order-none lg:col-span-2"
          >
            <Card className="flex flex-col gap-md lg:sticky lg:top-lg">
              <div className="flex items-start justify-between gap-sm">
                <h2 id="drawer-heading" className="text-heading">
                  {drawer.shift.service}, {nyDateTime(drawer.shift.start)}
                </h2>
                <a href={href(base, { shift: undefined })} className={buttonClasses('ghost')}>
                  Close
                </a>
              </div>
              <dl className="grid grid-cols-2 gap-xs text-small">
                <dt className="text-secondary">Status</dt>
                <dd>{stateWords(drawer.shift.state)}</dd>
                <dt className="text-secondary">Dogs</dt>
                <dd>{drawer.shift.dogs}</dd>
                <dt className="text-secondary">Owner</dt>
                <dd>
                  <a
                    className="underline underline-offset-4"
                    href={`/admin/customers/${drawer.shift.householdId}`}
                  >
                    {drawer.shift.owner ?? 'Owner'}
                  </a>
                </dd>
                <dt className="text-secondary">Address</dt>
                <dd>{drawer.shift.address ?? 'Not given'}</dd>
                {solo ? null : (
                  <>
                    <dt className="text-secondary">Walker</dt>
                    <dd>{drawer.shift.walker ?? 'None yet'}</dd>
                  </>
                )}
                <dt className="text-secondary">Price</dt>
                <dd>{formatCents(drawer.shift.priceCents)}</dd>
                {solo ? null : (
                  <>
                    <dt className="text-secondary">Pay</dt>
                    <dd>
                      {formatCents(drawer.shift.payCents)} at{' '}
                      {formatCents(drawer.shift.rateCentsPerHr)}/h
                    </dd>
                    <dt className="text-secondary">Take per hour</dt>
                    <dd>{formatCents(drawer.shift.takePerHrCents)}</dd>
                    <dt className="text-secondary">Pay band</dt>
                    <dd>
                      {formatCents(drawer.shift.bandMin)} to {formatCents(drawer.shift.bandMax)} an
                      hour
                    </dd>
                  </>
                )}
              </dl>
              {drawer.shift.overrideReason ? (
                <p className="text-small">Override: {drawer.shift.overrideReason}</p>
              ) : null}
              {drawer.shift.ownerNote ? (
                <p className="whitespace-pre-wrap text-small">
                  Owner note: {drawer.shift.ownerNote}
                </p>
              ) : null}
              {q.took ? (
                <p
                  role="status"
                  className={cx(
                    'rounded-control p-sm text-small font-bold',
                    q.took === 'ok' ? 'bg-success-tint text-success' : 'bg-danger-tint text-danger',
                  )}
                >
                  {q.took === 'ok'
                    ? 'It is on your list now.'
                    : `It could not go on your list: ${q.took}`}
                </p>
              ) : null}
              {drawer.shift.needsAttention ? (
                <p className="rounded-control bg-danger-tint p-sm text-small font-bold text-danger">
                  {solo ? 'Not on your list' : 'No walker yet'}, and it starts{' '}
                  {hoursText(drawer.shift.hoursUntil)}.
                </p>
              ) : null}

              {solo && drawer.shift.state === 'open' ? (
                <form action={takeWalkAction} className="flex flex-col gap-xs">
                  <input type="hidden" name="shiftId" value={drawer.shift.id} />
                  <input type="hidden" name="back" value={href(base, {})} />
                  <Button type="submit">Put it on my list</Button>
                  <p className="text-small text-secondary">
                    If it overlaps another walk you have, it stays here and you can move one of them
                    with the owner.
                  </p>
                </form>
              ) : null}

              {!solo && (drawer.shift.state === 'open' || drawer.shift.state === 'claimed') ? (
                <BoostPayForm
                  key={`boost-${drawer.shift.id}-${drawer.shift.payCents}`}
                  shift={{
                    id: drawer.shift.id,
                    walkerMinutes: drawer.shift.walkerMinutes,
                    priceCents: drawer.shift.priceCents,
                    payCents: drawer.shift.payCents,
                    rateCentsPerHr: drawer.shift.rateCentsPerHr,
                    bandMax: drawer.shift.bandMax,
                    takeFloor: cfg.pay.hardTakeFloorCentsPerHr,
                  }}
                />
              ) : null}
              {!solo && drawer.candidates ? (
                <SendOfferForm
                  key={`offer-${drawer.shift.id}-${drawer.offers.length}`}
                  shift={{
                    id: drawer.shift.id,
                    walkerMinutes: drawer.shift.walkerMinutes,
                    priceCents: drawer.shift.priceCents,
                    payCents: drawer.shift.payCents,
                    rateCentsPerHr: drawer.shift.rateCentsPerHr,
                    bandMax: drawer.shift.bandMax,
                    takeFloor: cfg.pay.hardTakeFloorCentsPerHr,
                  }}
                  candidates={drawer.candidates.eligible}
                  ineligible={drawer.candidates.ineligible}
                />
              ) : null}

              {!solo && drawer.offers.length ? (
                <section aria-labelledby="offers-heading" className="flex flex-col gap-xs">
                  <h3 id="offers-heading" className="font-sans text-label uppercase text-secondary">
                    Offers
                  </h3>
                  <ul className="flex flex-col gap-xs text-small">
                    {drawer.offers.map((o) => (
                      <li key={o.id}>
                        {o.walker}:{' '}
                        {o.status === 'sent'
                          ? `waiting, ends ${nyDateTime(o.expiresAt)}`
                          : o.status}
                        . <span className="text-secondary">{o.reason}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section aria-labelledby="events-heading" className="flex flex-col gap-xs">
                <h3 id="events-heading" className="font-sans text-label uppercase text-secondary">
                  History
                </h3>
                {drawer.events.length ? (
                  <ol className="flex flex-col gap-xs border-l border-default pl-md text-small">
                    {drawer.events.map((e) => (
                      <li key={e.id}>
                        <span className="font-bold">
                          {EVENT_WORDS[e.event] ?? e.event.replace(/_/g, ' ')}
                        </span>{' '}
                        <span className="text-secondary">
                          {nyDateTime(e.at)}
                          {e.actor ? `, ${e.actor}` : ''}
                        </span>
                        {e.detail ? (
                          <span className="block">{e.detail.replace(/_/g, ' ')}</span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-small text-secondary">Nothing yet.</p>
                )}
              </section>
            </Card>
          </aside>
        ) : null}
      </div>
    </>
  )
}
