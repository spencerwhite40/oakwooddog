import 'server-only'
import type { Config } from '@opc/config'
import { addLocalDays, localDate, zonedToUtc } from '@opc/core'
import { withUser } from '@/lib/db'
import { env } from '@/lib/env'
import { tasksDueToday, type TaskRow } from './adminTasks'

/**
 * D-01 dashboard. The alert strip is ordered by urgency, incidents first: emergencies, then urgent reports,
 * unacknowledged before acknowledged; then active weather holds; then open walks close to their start with no
 * walker; then overdue tasks.
 */

export type DashboardAlert =
  | { kind: 'incident'; id: string; severity: 'emergency' | 'urgent' | 'info'; type: string; status: 'open' | 'acknowledged'; createdAt: string; escalatesAt: string | null; escalatedAt: string | null; dogs: string | null }
  | { kind: 'weather_hold'; id: string; startsAt: string; endsAt: string; reason: string; zips: string[] | null }
  | { kind: 'open_soon'; count: number; firstStart: string }
  | { kind: 'overdue_tasks'; count: number }

export type AttentionShift = { id: string; start: string; service: string; dogs: string; owner: string | null; payCents: number; openOffers: number }
export type OpenTicket = { id: string; subject: string; name: string | null; status: string; createdAt: string; firstReplyAt: string | null }

export type Dashboard = {
  alerts: DashboardAlert[]
  figures: { todaysWalks: number; openSoon: number; takePerWalkerHourCents: number | null; openIncidents: number; newRequests: number }
  attention: AttentionShift[]
  tickets: OpenTicket[]
  tasks: TaskRow[]
  onCall: { phoneSet: boolean; adminPhones: number }
}

const SEVERITY_RANK = { emergency: 0, urgent: 1, info: 2 } as const

export function orderAlerts(alerts: DashboardAlert[]): DashboardAlert[] {
  const rank = (a: DashboardAlert) => {
    if (a.kind === 'incident') return SEVERITY_RANK[a.severity] * 2 + (a.status === 'open' ? 0 : 1)
    return { weather_hold: 10, open_soon: 11, overdue_tasks: 12 }[a.kind]
  }
  return [...alerts].sort((x, y) => rank(x) - rank(y) || (x.kind === 'incident' && y.kind === 'incident' ? x.createdAt.localeCompare(y.createdAt) : 0))
}

export async function loadDashboard(adminId: string, cfg: Config, now = new Date()): Promise<Dashboard> {
  const tz = cfg.timezone
  const today = localDate(now, tz)
  const dayFrom = zonedToUtc(today, '00:00', tz)
  const dayTo = zonedToUtc(addLocalDays(today, 1), '00:00', tz)
  const soon = new Date(now.getTime() + cfg.unclaimed.alertHours * 3_600_000)
  const ack = cfg.incidents.ackMinutes

  const read = await withUser(adminId, async (c) => {
    const f = (
      await c.query(
        `select
           (select count(*)::int from public.shifts where scheduled_start >= $1 and scheduled_start < $2 and state <> 'cancelled') as todays_walks,
           (select count(*)::int from public.shifts where state = 'open' and scheduled_start > $3 and scheduled_start <= $4) as open_soon,
           (select count(*)::int from public.incidents where status <> 'resolved') as open_incidents,
           (select sum(public.shift_price_cents(id) - coalesce(pay_override_cents, case when state = 'open' then posted_pay_cents else coalesce(locked_pay_cents, posted_pay_cents) end))::bigint
              from public.shifts where scheduled_start >= $1 and scheduled_start < $2 and state not in ('cancelled', 'no_show')) as take,
           (select sum(walker_minutes)::bigint from public.shifts where scheduled_start >= $1 and scheduled_start < $2 and state not in ('cancelled', 'no_show')) as minutes,
           (select count(*)::int from public.meet_greet_requests where status = 'new') as new_requests,
           (select count(*)::int from public.profiles where role = 'admin' and status = 'active' and deleted_at is null and phone is not null and phone <> '') as admin_phones`,
        [dayFrom, dayTo, now, soon],
      )
    ).rows[0]
    const incidents = (
      await c.query(
        `select i.id, i.severity::text, i.type, i.status::text, i.created_at, i.escalated_at,
           (select string_agg(d.name, ', ' order by d.name) from public.shifts s join public.dogs d on d.id = any (s.dog_ids) where s.id = i.shift_id) as dogs
         from public.incidents i where i.status <> 'resolved' order by i.created_at limit 20`,
      )
    ).rows
    const holds = (
      await c.query(`select id, starts_at, ends_at, reason, zips from public.weather_holds where lifted_at is null and ends_at > $1 and starts_at < $1::timestamptz + interval '2 days' order by starts_at`, [now])
    ).rows
    const attention = (
      await c.query(
        `select s.id, s.scheduled_start, sv.name as service, coalesce(s.pay_override_cents, s.posted_pay_cents) as pay,
           coalesce((select string_agg(d.name, ', ' order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '') as dogs,
           nullif(trim(concat_ws(' ', o.first_name, o.last_name)), '') as owner,
           (select count(*)::int from public.offers x where x.shift_id = s.id and x.status = 'sent' and (x.expires_at is null or x.expires_at > $1)) as offers
         from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id join public.profiles o on o.id = h.owner_id
         where s.state = 'open' and s.scheduled_start > $1 and s.scheduled_start <= $2 order by s.scheduled_start limit 10`,
        [now, soon],
      )
    ).rows
    const tickets = (
      await c.query(`select id, subject, name, status::text, created_at, first_reply_at from public.support_tickets where status <> 'resolved' order by created_at limit 8`)
    ).rows
    const overdue = (
      await c.query(`select count(*)::int as n from public.admin_tasks where status = 'open' and (case when snoozed_until > $1 then snoozed_until else due_at end) < $1`, [now])
    ).rows[0].n as number
    return { f, incidents, holds, attention, tickets, overdue }
  })
  const tasks = await tasksDueToday(adminId, tz, now)
  const { f } = read

  const alerts: DashboardAlert[] = read.incidents.map((i) => ({
    kind: 'incident' as const,
    id: i.id,
    severity: i.severity,
    type: i.type,
    status: i.status,
    createdAt: new Date(i.created_at).toISOString(),
    escalatedAt: i.escalated_at ? new Date(i.escalated_at).toISOString() : null,
    escalatesAt: i.status === 'open' && i.severity !== 'info' && !i.escalated_at ? new Date(new Date(i.created_at).getTime() + ack * 60_000).toISOString() : null,
    dogs: i.dogs,
  }))
  for (const h of read.holds) {
    alerts.push({ kind: 'weather_hold', id: h.id, startsAt: new Date(h.starts_at).toISOString(), endsAt: new Date(h.ends_at).toISOString(), reason: h.reason, zips: h.zips })
  }
  if (f.open_soon > 0 && read.attention[0]) alerts.push({ kind: 'open_soon', count: f.open_soon, firstStart: new Date(read.attention[0].scheduled_start).toISOString() })
  if (read.overdue > 0) alerts.push({ kind: 'overdue_tasks', count: read.overdue })

  const minutes = Number(f.minutes ?? 0)
  return {
    alerts: orderAlerts(alerts),
    figures: {
      todaysWalks: f.todays_walks,
      openSoon: f.open_soon,
      takePerWalkerHourCents: minutes > 0 ? Math.round((Number(f.take ?? 0) * 60) / minutes) : null,
      openIncidents: f.open_incidents,
      newRequests: f.new_requests,
    },
    attention: read.attention.map((r) => ({
      id: r.id,
      start: new Date(r.scheduled_start).toISOString(),
      service: r.service,
      dogs: r.dogs,
      owner: r.owner,
      payCents: r.pay ?? 0,
      openOffers: r.offers,
    })),
    tickets: read.tickets.map((t) => ({
      id: t.id,
      subject: t.subject,
      name: t.name,
      status: t.status,
      createdAt: new Date(t.created_at).toISOString(),
      firstReplyAt: t.first_reply_at ? new Date(t.first_reply_at).toISOString() : null,
    })),
    tasks,
    onCall: { phoneSet: Boolean(env().ADMIN_ONCALL_PHONE), adminPhones: f.admin_phones },
  }
}
