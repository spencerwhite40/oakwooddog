import type { Metadata } from 'next'
import { formatCents, localDate } from '@opc/core'
import { Banner, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { incidentLabel, SEVERITY_LABELS } from '@/lib/incidentTypes'
import { loadDashboard, type DashboardAlert } from '@/server/adminDashboard'
import { bookingHealth } from '@/server/bookingHealth'
import { taskKindLabel } from '@/server/adminTasks'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { shortAge } from '@/components/admin/sla'
import { Countdown } from '@/components/admin/ops/Countdown'

export const metadata: Metadata = { title: 'Admin dashboard', robots: { index: false } }

const timeOnly = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })

function Alert({ a, alertHours }: { a: DashboardAlert; alertHours: number }) {
  if (a.kind === 'incident') {
    const tone = a.severity === 'emergency' || a.status === 'open' ? 'error' : 'warning'
    return (
      <Banner
        tone={tone}
        title={`${SEVERITY_LABELS[a.severity]}: ${incidentLabel(a.type)}${a.dogs ? `, ${a.dogs}` : ''}`}
        action={
          <a href={`/admin/incidents/${a.id}`} className="min-h-tap font-bold underline underline-offset-4">
            Open
          </a>
        }
      >
        {a.status === 'open' ? (
          a.escalatesAt ? (
            <>
              Not acknowledged. The on-call phone gets a text in <Countdown to={a.escalatesAt} doneText="a moment" />.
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
        {a.reason}. {a.zips ? `ZIP codes ${a.zips.join(', ')}.` : 'The whole area.'} Walks booked into it are cancelled and credited.
      </Banner>
    )
  }
  if (a.kind === 'open_soon') {
    return (
      <Banner tone="warning" title={`${a.count} open walk${a.count === 1 ? '' : 's'} within ${alertHours} hours with no walker`}>
        The first starts at {timeOnly(a.firstStart)}. Send an offer or boost the pay from the schedule.
      </Banner>
    )
  }
  return (
    <Banner tone="info" title={`${a.count} overdue task${a.count === 1 ? '' : 's'}`}>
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
  const now = new Date()
  const today = localDate(now, cfg.timezone)
  const figures = [
    { label: "Today's walks", value: String(d.figures.todaysWalks), href: `/admin/schedule?view=day&date=${today}` },
    { label: `Open shifts under ${cfg.unclaimed.alertHours} hours`, value: String(d.figures.openSoon), href: `/admin/schedule?view=day&date=${today}&status=open` },
    { label: 'Take per walker hour today', value: d.figures.takePerWalkerHourCents == null ? 'None yet' : formatCents(d.figures.takePerWalkerHourCents), href: `/admin/schedule?view=day&date=${today}` },
    { label: 'Open incidents', value: String(d.figures.openIncidents), href: '/admin/incidents' },
    { label: 'New meet-and-greet requests', value: String(d.figures.newRequests), href: '/admin/meet-greet' },
  ]
  return (
    <>
      <h1 className="font-serif text-title">Dashboard</h1>

      {health.missing.length || health.usableWalkers === 0 ? (
        <Banner
          tone="error"
          title="Customers cannot book anything right now"
          action={
            <a href={health.missing.includes('home') && !health.missing.includes('hours') ? '/walker/profile' : '/walker/availability'} className="min-h-tap font-bold underline underline-offset-4">
              Fix it
            </a>
          }
        >
          {health.missing.includes('walker_profile')
            ? 'Solo mode is on but your account has no walker profile. Run the admin setup with walking turned on.'
            : health.missing.length
              ? `Every open time comes from your ${health.missing.map((m) => (m === 'hours' ? 'working hours' : 'home location')).join(' and ')}, and ${health.missing.length > 1 ? 'they are' : 'it is'} not set. Add ${health.missing.length > 1 ? 'them' : 'it'} in the walker app.`
              : 'No walker has working hours and a home location set, so no time can be offered.'}
        </Banner>
      ) : null}

      {d.alerts.length ? (
        <section aria-label="Alerts" className="flex flex-col gap-sm">
          {d.alerts.map((a) => (
            <Alert key={a.kind === 'incident' || a.kind === 'weather_hold' ? `${a.kind}-${a.id}` : a.kind} a={a} alertHours={cfg.unclaimed.alertHours} />
          ))}
        </section>
      ) : (
        <Banner tone="success" title="All clear">
          No open incidents, holds or walks at risk.
        </Banner>
      )}

      <ul className="grid gap-md sm:grid-cols-2 lg:grid-cols-5">
        {figures.map((x) => (
          <li key={x.label}>
            <a href={x.href} className="block">
              <Card className="flex flex-col gap-xs">
                <span className="font-serif text-price">{x.value}</span>
                <span className="text-small text-secondary">{x.label}</span>
              </Card>
            </a>
          </li>
        ))}
      </ul>

      <Card as="section" aria-labelledby="oncall-heading" className="flex flex-col gap-xs">
        <h2 id="oncall-heading" className="text-heading">
          On call
        </h2>
        {d.onCall.phoneSet ? (
          <p className="text-small">Unacknowledged urgent and emergency incidents text the on-call phone after {cfg.incidents.ackMinutes} minutes.</p>
        ) : (
          <p className="text-small text-danger">No on-call phone is set. Set ADMIN_ONCALL_PHONE so escalations reach someone.</p>
        )}
        <p className="text-small text-secondary">
          {d.onCall.adminPhones} active admin{d.onCall.adminPhones === 1 ? '' : 's'} with a phone number get new incident texts at once.
        </p>
      </Card>

      <DataTable
        caption="Shifts needing attention"
        headers={['Starts', 'Walk', 'Owner', 'Pay', 'Offers']}
        empty="Every walk close to its start has a walker."
        rows={d.attention.map((r) => ({
          key: r.id,
          cells: [
            <a key="t" href={`/admin/schedule?date=${localDate(new Date(r.start), cfg.timezone)}&shift=${r.id}`} className="font-bold underline underline-offset-4">
              {timeOnly(r.start)}
            </a>,
            `${r.service} for ${r.dogs}`,
            r.owner ?? '',
            formatCents(r.payCents),
            r.openOffers ? `${r.openOffers} waiting` : 'None',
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
            <a key="s" href={`/admin/support/${t.id}`} className="font-bold underline underline-offset-4">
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
        headers={['Task', 'Kind', 'Due', 'Owner']}
        empty="Nothing due today."
        rows={d.tasks.map((t) => ({
          key: t.id,
          cells: [
            <a key="t" href={`/admin/tasks/${t.id}`} className="font-bold underline underline-offset-4">
              {t.title}
            </a>,
            taskKindLabel(t.kind),
            nyDateTime(t.dueAt),
            t.assignee ?? 'Unassigned',
          ],
        }))}
      />
    </>
  )
}
