import type { Metadata } from 'next'
import { Banner, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { withUser } from '@/lib/db'

export const metadata: Metadata = { title: 'Admin dashboard', robots: { index: false } }

type Figures = { todays_walks: number; open_soon: number; open_incidents: number; new_requests: number }

/** D-01 dashboard: alert strip (incidents first) and the key figures. */
export default async function AdminDashboard() {
  const s = await requireAdmin()
  const f = await withUser<Figures>(s.userId, async (c) => {
    const r = await c.query(`
      select
        (select count(*)::int from public.shifts where (scheduled_start at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date and state <> 'cancelled') as todays_walks,
        (select count(*)::int from public.shifts where state = 'open' and scheduled_start between now() and now() + interval '6 hours') as open_soon,
        (select count(*)::int from public.incidents where status <> 'resolved') as open_incidents,
        (select count(*)::int from public.meet_greet_requests where status = 'new') as new_requests`)
    return r.rows[0] as Figures
  })
  const figures = [
    { label: "Today's walks", value: f.todays_walks, href: '/admin' },
    { label: 'Open shifts under 6 hours', value: f.open_soon, href: '/admin' },
    { label: 'Open incidents', value: f.open_incidents, href: '/admin/incidents' },
    { label: 'New meet-and-greet requests', value: f.new_requests, href: '/admin/meet-greet' },
  ]
  return (
    <>
      <h1 className="font-serif text-title">Dashboard</h1>
      {f.open_incidents > 0 ? (
        <Banner tone="error" title={`${f.open_incidents} open incident${f.open_incidents === 1 ? '' : 's'}`}>
          Acknowledge each one within 5 minutes.
        </Banner>
      ) : null}
      {f.open_soon > 0 ? (
        <Banner tone="warning" title={`${f.open_soon} open shift${f.open_soon === 1 ? '' : 's'} start within 6 hours`}>
          Send an offer to a walker or boost the pay.
        </Banner>
      ) : null}
      <ul className="grid gap-md sm:grid-cols-2 lg:grid-cols-4">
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
    </>
  )
}
