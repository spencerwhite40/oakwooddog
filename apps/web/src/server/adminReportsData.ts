import 'server-only'
import type { Config } from '@opc/config'
import { addLocalDays, localDate, marginReport, zonedToUtc, type MarginReport } from '@opc/core'
import { marginRows } from '@/lib/alerts'
import { withUser } from '@/lib/db'

/** D-15 reports (WP-6.6 margin, WP-6.7 alert list). Read as the signed-in admin. */

export type DateRange = { from: string; to: string }

const ISO = /^\d{4}-\d{2}-\d{2}$/
/** Local dates from the query, defaulting to the last 28 days, never more than a year and never reversed. */
export function pickRange(
  fromRaw: string | undefined,
  toRaw: string | undefined,
  now: Date,
  tz: string,
): DateRange {
  const today = localDate(now, tz)
  const ok = (v: string | undefined) =>
    v && ISO.test(v) && !Number.isNaN(Date.parse(v)) ? v : null
  let to = ok(toRaw) ?? today
  if (to > today) to = today
  let from = ok(fromRaw) ?? addLocalDays(to, -27)
  if (from > to) from = to
  if (from < addLocalDays(to, -366)) from = addLocalDays(to, -366)
  return { from, to }
}

/** Completed walks scheduled in the range. The rolling 7 and 28 day figures end on the range's last day. */
export async function loadMargin(
  adminId: string,
  r: DateRange,
  cfg: Config,
): Promise<MarginReport> {
  const start = zonedToUtc(r.from, '00:00', cfg.timezone)
  const end = new Date(zonedToUtc(addLocalDays(r.to, 1), '00:00', cfg.timezone).getTime() - 1)
  const rows = await withUser(adminId, (c) => marginRows(c, start, end))
  return marginReport(rows, end, cfg)
}

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s)
    ? `"${s.replace(/"/g, '""').replace(/^([=+\-@\t])/, "'$1")}"`
    : s
}
const dollars = (cents: number) => (cents / 100).toFixed(2)

/** D-15 export: one row per walk with its take, then the totals. */
export function marginCsv(m: MarginReport, tz: string): string {
  const out = [
    'Date,Service,Hours out at claim,Bucket,Price (USD),Walker pay (USD),Take (USD),Walker minutes,Take per walker-hour (USD),Under target,Under floor',
  ]
  for (const s of m.shifts) {
    out.push(
      [
        csvCell(localDate(s.start, tz)),
        csvCell(s.service),
        s.hoursOut == null ? '' : s.hoursOut.toFixed(1),
        csvCell(s.bucket),
        dollars(s.priceCents),
        dollars(s.payCents),
        dollars(s.takeCents),
        String(s.walkerMinutes),
        dollars(s.takePerHourCents),
        s.belowTarget ? 'yes' : 'no',
        s.belowFloor ? 'yes' : 'no',
      ].join(','),
    )
  }
  const t = m.total
  out.push(
    [
      'Total',
      '',
      '',
      '',
      dollars(t.revenueCents),
      dollars(t.payCents),
      dollars(t.takeCents),
      String(Math.round(t.hours * 60)),
      t.takePerHourCents == null ? '' : dollars(t.takePerHourCents),
      String(m.belowTarget),
      String(m.belowFloor),
    ].join(','),
  )
  return out.join('\r\n') + '\r\n'
}

/** Solo export: the founder makes every visit, so there is no walker pay to subtract. One row per visit. */
export function earningsCsv(m: MarginReport, tz: string): string {
  const out = ['Date,Service,Price (USD),Minutes,Earned per hour (USD)']
  for (const s of m.shifts) {
    const perHour = s.walkerMinutes > 0 ? Math.round((s.priceCents * 60) / s.walkerMinutes) : null
    out.push(
      [
        csvCell(localDate(s.start, tz)),
        csvCell(s.service),
        dollars(s.priceCents),
        String(s.walkerMinutes),
        perHour == null ? '' : dollars(perHour),
      ].join(','),
    )
  }
  const t = m.total
  const perHour = t.hours > 0 ? Math.round(t.revenueCents / t.hours) : null
  out.push(
    [
      'Total',
      String(t.shifts),
      dollars(t.revenueCents),
      String(Math.round(t.hours * 60)),
      perHour == null ? '' : dollars(perHour),
    ].join(','),
  )
  return out.join('\r\n') + '\r\n'
}

export type AlertRow = {
  id: string
  rule: string
  title: string
  body: string
  entity: string | null
  entityId: string | null
  createdAt: string
  emailedAt: string | null
  emailError: string | null
  resolvedAt: string | null
}

export async function loadAlerts(adminId: string, open = true): Promise<AlertRow[]> {
  return withUser(adminId, async (c) =>
    (
      await c.query(
        `select id, rule, title, body, entity, entity_id, created_at, emailed_at, email_error, resolved_at from public.admin_alerts
          where ($1 and resolved_at is null) or (not $1 and resolved_at is not null) order by created_at desc limit 100`,
        [open],
      )
    ).rows.map((r) => ({
      id: r.id,
      rule: r.rule,
      title: r.title,
      body: r.body,
      entity: r.entity,
      entityId: r.entity_id,
      createdAt: new Date(r.created_at).toISOString(),
      emailedAt: r.emailed_at ? new Date(r.emailed_at).toISOString() : null,
      emailError: r.email_error,
      resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    })),
  )
}
