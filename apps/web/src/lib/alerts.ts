import 'server-only'
import type { Config } from '@opc/config'
import { LOW_TAKE_ALERT_CENTS_PER_HR, formatCents, localDate, marginReport, type MarginShift } from '@opc/core'
import { withService, type Tx } from './db'
import { adminAlertAddress, sendMail } from './mail'

/**
 * WP-6.7 admin alerts. Each rule is a query that finds what needs a person now. A hit becomes one row in
 * admin_alerts (the dedupe key makes a rule fire once per thing) and one email to the admin alert address.
 * The alerts cron runs every 5 minutes; payout and webhook failures raise theirs the moment they happen.
 */

export type AlertRule = 'open_soon' | 'no_gps' | 'payment_failed' | 'payout_failed' | 'no_show' | 'take_floor' | 'webhook_failure' | 'low_take_7d'

export const ALERT_RULE_WORDS: Record<AlertRule, string> = {
  open_soon: 'Open walk starting soon',
  no_gps: 'No GPS from a walk',
  payment_failed: 'Payment failed',
  payout_failed: 'Payout failed twice',
  no_show: 'Walker no-show',
  take_floor: 'Take floor applied',
  webhook_failure: 'Stripe webhook failed',
  low_take_7d: 'Average take below $10 an hour',
}

/** Thresholds, here so the tests and the page say the same thing. */
export const ALERT_LIMITS = { openSoonHours: 6, gpsSilentMinutes: 5, lookbackHours: 24 } as const

export type NewAlert = {
  rule: AlertRule
  dedupeKey: string
  title: string
  body: string
  entity?: string
  entityId?: string
  data?: Record<string, unknown>
}

/** Records an alert once. Returns its id when it is new, null when the dedupe key was already used. */
export async function raiseAlert(c: Tx, a: NewAlert): Promise<string | null> {
  const r = await c.query(
    `insert into public.admin_alerts (rule, dedupe_key, title, body, entity, entity_id, data)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb) on conflict (dedupe_key) do nothing returning id`,
    [a.rule, a.dedupeKey, a.title, a.body, a.entity ?? null, a.entityId ?? null, JSON.stringify(a.data ?? {})],
  )
  return (r.rows[0]?.id as string | undefined) ?? null
}

const nyTime = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)

/** Every rule but the two raised in place. Each returns the alerts it would raise; raising is idempotent. */
export async function evaluateRules(c: Tx, now: Date, cfg: Config): Promise<NewAlert[]> {
  const out: NewAlert[] = []
  const L = ALERT_LIMITS

  const openSoon = (
    await c.query(
      `select s.id, s.scheduled_start, sv.name from public.shifts s join public.services sv on sv.id = s.service_id
        where s.state = 'open' and s.scheduled_start > $1::timestamptz and s.scheduled_start <= $1::timestamptz + make_interval(hours => $2)`,
      [now, L.openSoonHours],
    )
  ).rows
  for (const r of openSoon) {
    out.push({
      rule: 'open_soon',
      dedupeKey: `open_soon:${r.id}`,
      title: `${r.name} at ${nyTime(new Date(r.scheduled_start))} has no walker`,
      body: `This walk starts within ${L.openSoonHours} hours and nobody has claimed it. Offer it to a walker or call the owner.`,
      entity: 'shift',
      entityId: r.id,
    })
  }

  // A walk in progress whose phone has sent no point for 5 minutes (counted from the walk start if none yet).
  const silent = (
    await c.query(
      `select s.id, s.walk_started_at from public.shifts s
        where s.state = 'walking' and s.walk_started_at <= $1::timestamptz - make_interval(mins => $2)
          and not exists (select 1 from public.location_points lp where lp.shift_id = s.id and lp.recorded_at > $1::timestamptz - make_interval(mins => $2))`,
      [now, L.gpsSilentMinutes],
    )
  ).rows
  for (const r of silent) {
    out.push({
      rule: 'no_gps',
      dedupeKey: `no_gps:${r.id}`,
      title: 'A walk in progress has sent no GPS for 5 minutes',
      body: 'Check in with the walker. The phone may have lost signal or the app may be closed.',
      entity: 'shift',
      entityId: r.id,
    })
  }

  const failedPayments = (
    await c.query(
      `select id, card_cents, failure_count, failure_message from public.orders
        where status = 'failed' and last_failed_at > $1::timestamptz - make_interval(hours => $2)`,
      [now, L.lookbackHours],
    )
  ).rows
  for (const r of failedPayments) {
    out.push({
      rule: 'payment_failed',
      dedupeKey: `payment_failed:${r.id}:${r.failure_count}`,
      title: `A card payment of ${formatCents(r.card_cents)} failed`,
      body: `Stripe said: ${r.failure_message ?? 'declined'}. The owner has been asked to update the card.`,
      entity: 'order',
      entityId: r.id,
    })
  }

  // Backstop for the alert payouts raise in place, in case that run stopped before it could.
  const payouts = (
    await c.query(`select id, net_cents, attempts, failure_reason from public.payouts where status = 'failed' and attempts >= 2`)
  ).rows
  for (const r of payouts) out.push(payoutFailedAlert(r.id, r.net_cents, r.attempts, r.failure_reason))

  const noShows = (
    await c.query(
      `select s.id, s.scheduled_start from public.shifts s where s.state = 'no_show' and s.scheduled_start > $1::timestamptz - make_interval(hours => $2)`,
      [now, L.lookbackHours],
    )
  ).rows
  for (const r of noShows) {
    out.push({
      rule: 'no_show',
      dedupeKey: `no_show:${r.id}`,
      title: `Walker no-show at ${nyTime(new Date(r.scheduled_start))}`,
      body: 'The walk was marked a no-show. A replacement task is on the board for the team.',
      entity: 'shift',
      entityId: r.id,
    })
  }

  const floors = (
    await c.query(
      `select s.id, s.scheduled_start from public.shifts s
        where s.take_floor_applied and s.claimed_at > $1::timestamptz - make_interval(hours => $2)`,
      [now, L.lookbackHours],
    )
  ).rows
  for (const r of floors) {
    out.push({
      rule: 'take_floor',
      dedupeKey: `take_floor:${r.id}`,
      title: `The take floor capped pay on the walk at ${nyTime(new Date(r.scheduled_start))}`,
      body: `Pay was held so the business keeps at least ${formatCents(cfg.pay.hardTakeFloorCentsPerHr)} an hour. Check the price or the ramp for this kind of walk.`,
      entity: 'shift',
      entityId: r.id,
    })
  }

  const from = new Date(now.getTime() - 8 * 86_400_000)
  const rows = await marginRows(c, from, now)
  const m = marginReport(rows, now, cfg)
  if (m.rolling7.shifts > 0 && m.rolling7.takePerHourCents != null && m.rolling7.takePerHourCents < LOW_TAKE_ALERT_CENTS_PER_HR) {
    const day = localDate(now, cfg.timezone)
    out.push({
      rule: 'low_take_7d',
      dedupeKey: `low_take_7d:${day}`,
      title: `Average take over 7 days is ${formatCents(m.rolling7.takePerHourCents)} an hour`,
      body: `That is under ${formatCents(LOW_TAKE_ALERT_CENTS_PER_HR)} an hour across ${m.rolling7.shifts} walks. The margin report shows which walks pulled it down.`,
      entity: 'report',
      entityId: day,
      data: { takePerHourCents: m.rolling7.takePerHourCents, shifts: m.rolling7.shifts },
    })
  }
  return out
}

export function payoutFailedAlert(id: string, netCents: number, attempts: number, reason: string | null): NewAlert {
  return {
    rule: 'payout_failed',
    dedupeKey: `payout_failed:${id}`,
    title: `A payout of ${formatCents(netCents)} has failed ${attempts} times`,
    body: `Stripe said: ${reason ?? 'refused'}. It tries again each day. You can retry it now or mark it paid another way.`,
    entity: 'payout',
    entityId: id,
  }
}

/** Completed walks with what the owner paid and what the walker earned, for the margin report and its alert. */
export async function marginRows(c: Tx, from: Date, to: Date): Promise<MarginShift[]> {
  const r = await c.query(`select * from public.admin_margin_rows($1, $2)`, [from, to])
  return r.rows.map((x) => ({
    id: x.id,
    service: x.service_code,
    start: new Date(x.scheduled_start),
    claimedAt: x.claimed_at ? new Date(x.claimed_at) : null,
    priceCents: Number(x.price_cents),
    payCents: Number(x.pay_cents),
    walkerMinutes: Number(x.walker_minutes),
    lockedRateCentsPerHr: x.locked_rate_cents_per_hr == null ? null : Number(x.locked_rate_cents_per_hr),
    takeFloorApplied: x.take_floor_applied,
  }))
}

/** Emails each alert not sent yet. Failures are kept on the row and tried again next run. */
export async function emailPendingAlerts(): Promise<{ emailed: number; failed: number }> {
  const to = adminAlertAddress()
  const pending = await withService(
    async (c) => (await c.query(`select id, rule, title, body from public.admin_alerts where emailed_at is null order by created_at limit 50`)).rows,
  )
  let emailed = 0
  let failed = 0
  for (const a of pending) {
    const sent = to
      ? await sendMail({ to, subject: `Oakwood alert: ${a.title}`, text: `${a.body}\n\nSee every open alert at /admin/reports?tab=alerts`, tag: `alert_${a.rule}` })
      : { ok: false }
    await withService((c) =>
      c.query(`update public.admin_alerts set emailed_at = case when $2 then now() end, email_error = case when $2 then null else $3 end where id = $1`, [
        a.id,
        sent.ok,
        to ? 'The mail service refused the message' : 'No admin alert address is set',
      ]),
    )
    if (sent.ok) emailed++
    else failed++
  }
  return { emailed, failed }
}

/** The 5-minute alerts job. */
export async function runAlerts(now: Date, cfg: Config): Promise<{ raised: number; emailed: number; failed: number }> {
  const raised = await withService(async (c) => {
    let n = 0
    for (const a of await evaluateRules(c, now, cfg)) if (await raiseAlert(c, a)) n++
    return n
  })
  const mail = await emailPendingAlerts()
  return { raised, ...mail }
}

/** The Stripe webhook route calls this when an event could not be processed (the event itself rolled back). */
export async function recordWebhookFailure(eventId: string | null, eventType: string | null, message: string): Promise<void> {
  try {
    await withService((c) =>
      raiseAlert(c, {
        rule: 'webhook_failure',
        dedupeKey: `webhook_failure:${eventId ?? new Date().toISOString().slice(0, 13)}`,
        title: `A Stripe webhook${eventType ? ` (${eventType})` : ''} could not be processed`,
        body: `Stripe will send it again. If this keeps happening, check the server log. Error: ${message.slice(0, 200)}`,
        entity: 'webhook_event',
        entityId: eventId ?? undefined,
      }),
    )
    await emailPendingAlerts()
  } catch (e) {
    console.error('[alerts] could not record a webhook failure', (e as Error).message)
  }
}
