import type { Metadata } from 'next'
import { Download } from 'lucide-react'
import { formatCents, formatRate } from '@opc/core'
import { Badge, Button, Card, Icon, TextField, buttonClasses, cardClasses, cx } from '@opc/ui'
import { BarRow } from '@/components/admin/BarRow'
import { requireAdmin } from '@/lib/auth'
import { ALERT_RULE_WORDS, type AlertRule } from '@/lib/alerts'
import { getConfig } from '@/lib/config'
import { loadScorecards } from '@/lib/walkerMetrics'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { resolveAlertAction } from '@/server/adminReports'
import { loadAlerts, loadMargin, pickRange } from '@/server/adminReportsData'

export const metadata: Metadata = { title: 'Reports', robots: { index: false } }

const TABS = [
  { key: 'margin', label: 'Margin' },
  { key: 'scorecards', label: 'Walker scorecards' },
  { key: 'alerts', label: 'Alerts' },
] as const
type Tab = (typeof TABS)[number]['key']

const SERVICE: Record<string, string> = { walk30: '30-minute walk', walk60: '60-minute walk', checkin15: '15-minute check-in', dropin30: 'Drop-in visit', overnight: 'Overnight stay' }
const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y!, m! - 1, d!, 12)))
}
const rate = (c: number | null) => (c == null ? 'No walks' : formatRate(c))
const walks = (n: number) => `${n} ${n === 1 ? 'walk' : 'walks'}`

/**
 * D-15 reports. This phase builds the margin dashboard (WP-6.6), the walker scorecards (WP-6.5) and the alert
 * list (WP-6.7). The other D-15 reports (utilization, fill rate, repeat booking, support volume) are not built yet.
 */
export default async function Reports({ searchParams }: { searchParams: Promise<{ tab?: string; from?: string; to?: string }> }) {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const q = await searchParams
  const tab: Tab = TABS.some((t) => t.key === q.tab) ? (q.tab as Tab) : 'margin'
  const range = pickRange(q.from, q.to, new Date(), cfg.timezone)
  return (
    <>
      <h1 className="font-serif text-title">Reports</h1>
      <nav aria-label="Reports" className="flex flex-wrap gap-sm">
        {TABS.map((t) => (
          <a key={t.key} href={`/admin/reports?tab=${t.key}`} aria-current={t.key === tab ? 'page' : undefined} className={buttonClasses(t.key === tab ? 'primary' : 'secondary')}>
            {t.label}
          </a>
        ))}
      </nav>
      {tab === 'margin' ? await MarginTab({ adminId: s.userId, range, cfg }) : null}
      {tab === 'scorecards' ? await ScorecardsTab({ adminId: s.userId, cfg }) : null}
      {tab === 'alerts' ? await AlertsTab({ adminId: s.userId }) : null}
    </>
  )
}

async function MarginTab({ adminId, range, cfg }: { adminId: string; range: { from: string; to: string }; cfg: Awaited<ReturnType<typeof getConfig>> }) {
  const m = await loadMargin(adminId, range, cfg)
  const maxWeek = Math.max(1, ...m.byWeek.map((w) => w.revenueCents))
  const scale = Math.max(m.targetCentsPerHr * 2, ...m.byService.map((g) => g.takePerHourCents ?? 0))
  return (
    <>
      <form method="get" action="/admin/reports" aria-label="Date range" className={cx(cardClasses(), 'flex flex-wrap items-end gap-sm p-md')}>
        <input type="hidden" name="tab" value="margin" />
        <TextField label="From" name="from" type="date" defaultValue={range.from} />
        <TextField label="To" name="to" type="date" defaultValue={range.to} />
        <Button type="submit" variant="secondary">
          Show
        </Button>
        <a href={`/admin/reports/margin?from=${range.from}&to=${range.to}`} className={buttonClasses('primary')} download>
          <Icon icon={Download} />
          Export
        </a>
      </form>

      <section aria-label="Take per walker-hour" className="grid gap-sm md:grid-cols-3">
        <Figure label="Rolling 7 days" value={rate(m.rolling7.takePerHourCents)} note={walks(m.rolling7.shifts)} warn={m.rolling7.takePerHourCents != null && m.rolling7.takePerHourCents < m.targetCentsPerHr} />
        <Figure label="Rolling 28 days" value={rate(m.rolling28.takePerHourCents)} note={walks(m.rolling28.shifts)} warn={m.rolling28.takePerHourCents != null && m.rolling28.takePerHourCents < m.targetCentsPerHr} />
        <Figure
          label={`${dayLabel(range.from)} to ${dayLabel(range.to)}`}
          value={rate(m.total.takePerHourCents)}
          note={`Target ${formatRate(m.targetCentsPerHr)}, floor ${formatRate(m.floorCentsPerHr)}. ${walks(m.belowTarget)} under target, ${m.belowFloor} under the floor.`}
          warn={m.belowFloor > 0}
        />
      </section>

      <Card as="section" aria-labelledby="by-service" className="flex flex-col gap-sm">
        <h2 id="by-service" className="text-heading">
          Take per walker-hour by service
        </h2>
        {m.byService.length ? (
          m.byService.map((g) => (
            <BarRow key={g.key} label={`${SERVICE[g.key] ?? g.key}, ${walks(g.shifts)}`} value={g.takePerHourCents ?? 0} max={scale} valueText={rate(g.takePerHourCents)} />
          ))
        ) : (
          <p className="text-body text-secondary">No finished walks in this range.</p>
        )}
      </Card>

      <DataTable
        caption="Claims by hours out"
        headers={['Hours out at claim', 'Walks', 'Share', 'Average locked rate', 'Take per walker-hour']}
        align={['left', 'right', 'right', 'right', 'right']}
        rows={m.byBucket.map((b) => ({
          key: b.key,
          cells: [b.key === 'not claimed' ? 'Not claimed ahead' : `${b.key.charAt(0).toUpperCase()}${b.key.slice(1)} hours`, String(b.shifts), `${Math.round(b.share * 100)}%`, b.avgLockedRateCentsPerHr == null ? '' : formatRate(b.avgLockedRateCentsPerHr), rate(b.takePerHourCents)],
        }))}
      />

      <Card as="section" aria-labelledby="by-week" className="flex flex-col gap-sm">
        <h2 id="by-week" className="text-heading">
          Revenue, payouts and take by week
        </h2>
        {m.byWeek.length ? (
          m.byWeek.map((w) => (
            <BarRow
              key={w.weekStart}
              label={`Week of ${dayLabel(w.weekStart)}`}
              value={w.revenueCents}
              max={maxWeek}
              valueText={`${formatCents(w.revenueCents)} in, ${formatCents(w.payCents)} to walkers, ${formatCents(w.takeCents)} kept`}
            />
          ))
        ) : (
          <p className="text-body text-secondary">No finished walks in this range.</p>
        )}
      </Card>

      <DataTable
        caption="Walks under the target"
        headers={['When', 'Service', 'Price', 'Pay', 'Take per walker-hour', 'Floor']}
        align={['left', 'left', 'right', 'right', 'right', 'left']}
        empty="Every walk in this range met the target."
        rows={m.shifts
          .filter((x) => x.belowTarget)
          .slice(0, 50)
          .map((x) => ({
            key: x.id,
            cells: [
              nyDateTime(x.start.toISOString()),
              SERVICE[x.service] ?? x.service,
              formatCents(x.priceCents),
              formatCents(x.payCents),
              <span key="t" className={x.belowFloor ? 'text-danger' : undefined}>
                {formatRate(x.takePerHourCents)}
              </span>,
              x.takeFloorApplied ? 'Floor applied' : x.belowFloor ? 'Under the floor' : '',
            ],
          }))}
      />
    </>
  )
}

async function ScorecardsTab({ adminId, cfg }: { adminId: string; cfg: Awaited<ReturnType<typeof getConfig>> }) {
  const rows = await loadScorecards(adminId, cfg)
  return (
    <DataTable
      caption="Walker scorecards, last 28 days"
      headers={['Walker', 'Walks', 'Average rating', 'Flags']}
      align={['left', 'right', 'right', 'left']}
      empty="No approved walkers yet."
      rows={rows.map((r) => ({
        key: r.walkerId,
        cells: [
          <a key="n" href={`/admin/reports/walkers/${r.walkerId}`} className="underline underline-offset-4">
            {r.name}
          </a>,
          String(r.walks28),
          r.avgRating == null ? '' : r.avgRating.toFixed(2),
          r.flags.length ? (
            <span key="f" className="flex flex-wrap gap-xs">
              {r.flags.map((f) => (
                <Badge key={f.code} tone="warning">
                  {f.label}
                </Badge>
              ))}
            </span>
          ) : (
            <Badge key="ok" tone="success">
              None
            </Badge>
          ),
        ],
      }))}
    />
  )
}

async function AlertsTab({ adminId }: { adminId: string }) {
  const open = await loadAlerts(adminId, true)
  return (
    <DataTable
      caption={`Open alerts (${open.length})`}
      headers={['When', 'Rule', 'What happened', 'Email', '']}
      empty="No open alerts."
      rows={open.map((a) => ({
        key: a.id,
        cells: [
          nyDateTime(a.createdAt),
          ALERT_RULE_WORDS[a.rule as AlertRule] ?? a.rule,
          <span key="t" className="flex flex-col">
            <strong>{a.title}</strong>
            <span className="text-secondary">{a.body}</span>
          </span>,
          a.emailedAt ? `Sent ${nyDateTime(a.emailedAt)}` : (a.emailError ?? 'Waiting'),
          <form key="r" action={resolveAlertAction}>
            <input type="hidden" name="alertId" value={a.id} />
            <Button type="submit" variant="secondary">
              Mark handled
            </Button>
          </form>,
        ],
      }))}
    />
  )
}

function Figure({ label, value, note, warn }: { label: string; value: string; note: string; warn: boolean }) {
  return (
    <Card className="flex flex-col gap-xs">
      <span className="text-small text-secondary">{label}</span>
      <span className={cx('font-serif text-price tabular-nums', warn && 'text-danger')}>{value}</span>
      <span className="text-small text-secondary">{note}</span>
    </Card>
  )
}
