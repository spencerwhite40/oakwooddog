import type { Metadata } from 'next'
import { formatCents, localDate } from '@opc/core'
import { Banner, Card, cx } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { incidentLabel, SEVERITY_LABELS } from '@/lib/incidentTypes'
import { loadDashboard, type DashboardAlert } from '@/server/adminDashboard'
import { bookingHealth, type BookingHealth } from '@/server/bookingHealth'
import { setMeUpAsWalkerAction } from '@/server/adminSolo'
import { demoDataSummary } from '@/server/adminDemoData'
import { taskKindLabel } from '@/server/adminTasks'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { shortAge } from '@/components/admin/sla'
import { Countdown } from '@/components/admin/ops/Countdown'
import { RoutePlan } from '@/components/schedule/RoutePlan'
import { loadDayRoute } from '@/server/dayRoute'

export const metadata: Metadata = { title: 'Admin dashboard', robots: { index: false } }

const timeOnly = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  })

/** Solo: what is missing before any time can be offered, and what "Fix it for me" fills in. */
function soloGap(missing: BookingHealth['missing']): string {
  const none = missing.includes('walker_profile')
  const parts = [
    none ? 'walker profile' : null,
    none || missing.includes('hours') ? 'working hours' : null,
    none || missing.includes('home') ? 'starting point' : null,
  ].filter(Boolean) as string[]
  const list =
    parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `Every open time comes from your ${list}, and ${parts.length > 1 ? 'they are' : 'it is'} not set. Fix it for me fills in 6:00 AM to 10:00 PM every day, starting from the middle of Oakwood. You can change both right after.`
}

function Alert({ a, alertHours, solo }: { a: DashboardAlert; alertHours: number; solo: boolean }) {
  if (a.kind === 'incident') {
    const tone = a.severity === 'emergency' || a.status === 'open' ? 'error' : 'warning'
    return (
      <Banner
        tone={tone}
        title={`${SEVERITY_LABELS[a.severity]}: ${incidentLabel(a.type)}${a.dogs ? `, ${a.dogs}` : ''}`}
        action={
          <a
            href={`/admin/incidents/${a.id}`}
            className="min-h-tap font-bold underline underline-offset-4"
          >
            Open
          </a>
        }
      >
        {a.status === 'open' ? (
          a.escalatesAt ? (
            <>
              Not acknowledged. The on-call phone gets a text in{' '}
              <Countdown to={a.escalatesAt} doneText="a moment" />.
            </>
          ) : a.escalatedAt ? (
            `Not acknowledged. The on-call phone was texted at ${timeOnly(a.escalatedAt)}.`
          ) : (
            'Not acknowledged yet.'
          )
        ) : (
          `Acknowledged, reported ${nyDateTime(a.createdAt)}. Resolve it when it is closed.`
        )}
      </Banner>
    )
  }
  if (a.kind === 'weather_hold') {
    return (
      <Banner
        tone="warning"
        title={`Weather hold ${nyDateTime(a.startsAt)} to ${nyDateTime(a.endsAt)}`}
        action={
          <a href="/admin/weather" className="min-h-tap font-bold underline underline-offset-4">
            Open
          </a>
        }
      >
        {a.reason}. {a.zips ? `ZIP codes ${a.zips.join(', ')}.` : 'The whole area.'} Walks booked
        into it are cancelled and credited.
      </Banner>
    )
  }
  if (a.kind === 'open_soon') {
    return (
      <Banner
        tone="warning"
        title={`${a.count} walk${a.count === 1 ? '' : 's'} in the next ${alertHours} hours ${solo ? 'not on your list yet' : 'with no walker'}`}
        action={
          <a
            href={solo ? '/walker/board' : '/admin/schedule'}
            className="min-h-tap font-bold underline underline-offset-4"
          >
            {solo ? 'Take it' : 'Open'}
          </a>
        }
      >
        The first starts at {timeOnly(a.firstStart)}.{' '}
        {solo
          ? 'Take it from your walk board, or move it on the schedule.'
          : 'Send an offer or boost the pay from the schedule.'}
      </Banner>
    )
  }
  return (
    <Banner
      tone="info"
      title={`${a.count} overdue task${a.count === 1 ? '' : 's'}`}
      action={
        <a href="/admin/tasks" className="min-h-tap font-bold underline underline-offset-4">
          Tasks
        </a>
      }
    >
      They are at the top of Due today on the task board.
    </Banner>
  )
}

/** D-01 dashboard: alert strip (incidents first), the key figures, what needs attention, and on-call status. */
export default async function AdminDashboard() {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const d = await loadDashboard(s.userId, cfg)
  const health = await bookingHealth()
  const demo = await demoDataSummary()
  const now = new Date()
  const today = localDate(now, cfg.timezone)
  const solo = cfg.solo.enabled
  // Solo: the morning view is your own day, in order, with drive times. Each visit opens the walk screen.
  const myDay =
    solo && !health.missing.includes('walker_profile')
      ? await loadDayRoute(s.userId, today, cfg.timezone)
      : null
  const figures = [
    {
      label: "Today's walks",
      value: String(d.figures.todaysWalks),
      href: `/admin/schedule?view=day&date=${today}`,
    },
    {
      label: solo
        ? `Not on your list, next ${cfg.unclaimed.alertHours} hours`
        : `Open shifts under ${cfg.unclaimed.alertHours} hours`,
      value: String(d.figures.openSoon),
      href: `/admin/schedule?view=day&date=${today}&status=open`,
    },
    // A walker-pay margin means nothing when the founder makes every visit.
    ...(solo
      ? []
      : [
          {
            label: 'Take per walker hour today',
            value:
              d.figures.takePerWalkerHourCents == null
                ? 'None yet'
                : formatCents(d.figures.takePerWalkerHourCents),
            href: `/admin/schedule?view=day&date=${today}`,
          },
        ]),
    {
      label: 'New introduction requests',
      value: String(d.figures.newRequests),
      href: '/admin/meet-greet',
    },
    { label: 'Open incidents', value: String(d.figures.openIncidents), href: '/admin/incidents' },
  ]
  return (
    <>
      <h1 className="font-serif text-title">Dashboard</h1>

      {health.missing.length || health.usableWalkers === 0 ? (
        <Banner
          tone="error"
          title="Customers cannot book anything right now"
          action={
            health.solo ? (
              <form action={setMeUpAsWalkerAction}>
                <button type="submit" className="min-h-tap font-bold underline underline-offset-4">
                  Fix it for me
                </button>
              </form>
            ) : (
              <a href="/admin/walkers" className="min-h-tap font-bold underline underline-offset-4">
                See walkers
              </a>
            )
          }
        >
          {health.solo
            ? soloGap(health.missing)
            : 'No walker has working hours and a starting point set, so no time can be offered.'}
        </Banner>
      ) : null}

      {demo ? (
        <Banner
          tone="warning"
          title="Demo data is still here"
          action={
            <a href="/admin/team#demo" className="min-h-tap font-bold underline underline-offset-4">
              Review and remove
            </a>
          }
        >
          {demo.people} test account{demo.people === 1 ? '' : 's'} and {demo.households} test
          household{demo.households === 1 ? '' : 's'} from the setup are mixed in with your schedule
          and customers. Remove them before your first real booking.
        </Banner>
      ) : null}

      {d.alerts.length ? (
        <section aria-label="Alerts" className="flex flex-col gap-sm">
          {d.alerts.map((a) => (
            <Alert
              key={
                a.kind === 'incident' || a.kind === 'weather_hold' ? `${a.kind}-${a.id}` : a.kind
              }
              a={a}
              alertHours={cfg.unclaimed.alertHours}
              solo={solo}
            />
          ))}
        </section>
      ) : (
        <Banner tone="success" title="All clear">
          No open incidents, holds or walks at risk.
        </Banner>
      )}

      <ul
        className={cx(
          'grid grid-cols-2 gap-sm md:gap-md',
          figures.length === 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4',
        )}
      >
        {figures.map((x) => (
          <li key={x.label}>
            <a href={x.href} className="block h-full">
              <Card className="flex h-full flex-col gap-xs">
                <span className="font-serif text-price lining-nums tabular-nums">{x.value}</span>
                <span className="text-small text-secondary">{x.label}</span>
              </Card>
            </a>
          </li>
        ))}
      </ul>

      {myDay ? (
        myDay.visits.length ? (
          <RoutePlan route={myDay} title="Your day" visitHref={(id) => `/walker/shifts/${id}`} />
        ) : (
          <Card as="section" aria-labelledby="day-heading" className="flex flex-col gap-xs">
            <h2 id="day-heading" className="text-heading">
              Your day
            </h2>
            <p className="text-body text-secondary">
              No visits today. New bookings land here and on your calendar as they come in.
            </p>
          </Card>
        )
      ) : null}

      <Card as="section" aria-labelledby="oncall-heading" className="flex flex-col gap-xs">
        <h2 id="oncall-heading" className="text-heading">
          On call
        </h2>
        {d.onCall.adminPhones > 0 ? (
          <p className="text-small">
            {d.onCall.adminPhones === 1
              ? 'New incidents text your phone the moment they are reported.'
              : `New incidents text all ${d.onCall.adminPhones} admins with a phone number at once.`}
          </p>
        ) : (
          <p className="text-small text-danger">
            No admin has a phone number, so nobody is texted about new incidents. Add your mobile
            number to your account.
          </p>
        )}
        <p className="text-small text-secondary">
          {d.onCall.phoneSet
            ? `If an urgent incident is not acknowledged within ${cfg.incidents.ackMinutes} minutes, the backup on-call phone is texted too.`
            : `No backup phone is set for incidents nobody acknowledges within ${cfg.incidents.ackMinutes} minutes. Add one as ADMIN_ONCALL_PHONE in the server settings, for example a family member or a pet-sitter friend who can step in.`}
        </p>
      </Card>

      <DataTable
        caption={solo ? 'Walks not on your list yet' : 'Shifts needing attention'}
        headers={solo ? ['Starts', 'Walk', 'Owner'] : ['Starts', 'Walk', 'Owner', 'Pay', 'Offers']}
        empty={
          solo
            ? 'Every walk coming up is on your list.'
            : 'Every walk close to its start has a walker.'
        }
        rows={d.attention.map((r) => ({
          key: r.id,
          cells: [
            <a
              key="t"
              href={`/admin/schedule?date=${localDate(new Date(r.start), cfg.timezone)}&shift=${r.id}`}
              className="font-bold underline underline-offset-4"
            >
              {timeOnly(r.start)}
            </a>,
            `${r.service} for ${r.dogs}`,
            r.owner ?? '',
            ...(solo
              ? []
              : [formatCents(r.payCents), r.openOffers ? `${r.openOffers} waiting` : 'None']),
          ],
        }))}
      />

      <DataTable
        caption="Open support tickets"
        headers={['Subject', 'From', 'Age', 'Status']}
        empty="No open tickets."
        rows={d.tickets.map((t) => ({
          key: t.id,
          cells: [
            <a
              key="s"
              href={`/admin/support/${t.id}`}
              className="font-bold underline underline-offset-4"
            >
              {t.subject}
            </a>,
            t.name ?? '',
            shortAge(t.createdAt, now),
            t.status === 'waiting' ? 'Waiting on them' : t.firstReplyAt ? 'Open' : 'No reply yet',
          ],
        }))}
      />

      <DataTable
        caption="Tasks due today"
        headers={solo ? ['Task', 'Due'] : ['Task', 'Kind', 'Due', 'Assigned to']}
        empty="Nothing due today."
        rows={d.tasks.map((t) => ({
          key: t.id,
          cells: [
            <a
              key="t"
              href={`/admin/tasks/${t.id}`}
              className="font-bold underline underline-offset-4"
            >
              {t.title}
            </a>,
            ...(solo
              ? [nyDateTime(t.dueAt)]
              : [taskKindLabel(t.kind), nyDateTime(t.dueAt), t.assignee ?? 'Unassigned']),
          ],
        }))}
      />
    </>
  )
}
