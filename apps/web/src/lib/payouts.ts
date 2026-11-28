import 'server-only'
import type { Config } from '@opc/config'
import { addLocalDays, localDate, previousPayPeriod, weekStartMonday, zonedToUtc } from '@opc/core'
import { emailPendingAlerts, payoutFailedAlert, raiseAlert } from './alerts'
import { rpc, withService } from './db'
import { payments } from './stripe'

/**
 * WP-6.2 weekly payouts. Two steps, so the admin approves each batch on D-09 before money moves:
 *  1. build: on the payout weekday after 09:00 local, every walker's unbatched pay lines and deductions for
 *     the week before become one payout (system_build_payouts, idempotent per walker and week).
 *  2. pay: every approved payout with money to send becomes one Stripe transfer to the walker's Express account.
 *
 * Paying is safe to run any number of times. Each payout row is locked while it is paid; before sending we
 * look for a transfer already made for it (transfer_group payout_<id>), and the idempotency key is the payout
 * id plus the attempt number, so a crash between Stripe and our commit never pays twice.
 * A walker deactivated since the week still gets paid what they earned: nothing here checks their status.
 */

export const PAYOUT_LIMITS = { buildHourLocal: 9, retryAfterHours: 24, maxAttempts: 5, alertAfterAttempts: 2 } as const

export type PayOutcome = 'paid' | 'already_paid' | 'held' | 'failed' | 'skipped'

/** Builds the week before `now` once it is the payout weekday at 09:00 or later (or any later day that week). */
export async function buildDuePayouts(now: Date, cfg: Config): Promise<{ periodStart: string; created: number; existing: number } | null> {
  const tz = cfg.timezone
  const today = localDate(now, tz)
  const monday = weekStartMonday(today)
  // payouts.weekday uses 0 = Sunday; the build day is that weekday inside the current Monday-to-Sunday week.
  const offset = (cfg.payouts.weekday + 6) % 7
  const buildDay = zonedToUtc(addLocalDays(monday, offset), `${String(PAYOUT_LIMITS.buildHourLocal).padStart(2, '0')}:00`, tz)
  if (now < buildDay) return null
  const { start } = previousPayPeriod(now, tz)
  return buildPayouts(start)
}

export async function buildPayouts(periodStart: string): Promise<{ periodStart: string; created: number; existing: number }> {
  const r = await withService((c) => rpc<{ created: number; existing: number }>(c, 'system_build_payouts', [periodStart]))
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`)
  return { periodStart, created: r.data.created, existing: r.data.existing }
}

/** Sends one payout. Returns what happened; never throws for a refused transfer. */
export async function payOne(payoutId: string, now: Date = new Date()): Promise<PayOutcome> {
  const gw = payments()
  let alerted = false
  const outcome = await withService(async (c): Promise<PayOutcome> => {
    const p = (
      await c.query(
        `select po.id, po.walker_id, po.status::text as status, po.net_cents, po.attempts, po.approved_at, po.period_start::text as period_start,
                po.period_end::text as period_end, po.failure_alerted_at, w.stripe_connect_id, w.payouts_enabled
           from public.payouts po join public.walker_profiles w on w.user_id = po.walker_id
          where po.id = $1 for update of po skip locked`,
        [payoutId],
      )
    ).rows[0]
    if (!p) return 'skipped'
    if (p.status === 'paid') return 'already_paid'
    if (p.status === 'carried' || !p.approved_at || p.net_cents <= 0) return 'skipped'
    if (!p.stripe_connect_id || !p.payouts_enabled) {
      await c.query(`update public.payouts set status = 'held', next_retry_at = null where id = $1 and status::text <> 'held'`, [p.id])
      return 'held'
    }
    const group = `payout_${p.id}`
    const done = async (transferId: string) => {
      await c.query(
        `update public.payouts set status = 'paid', stripe_transfer_id = $2, paid_at = $3, next_retry_at = null, failure_reason = null where id = $1`,
        [p.id, transferId, now],
      )
      await c.query(`select public.outbox($1, 'payout_sent', $2::jsonb, now(), $3)`, [
        p.walker_id,
        JSON.stringify({ amountCents: p.net_cents, payoutId: p.id, periodStart: p.period_start, periodEnd: p.period_end }),
        `payout-sent:${p.id}`,
      ])
    }
    // A transfer from an earlier run that did not get recorded: record it, do not send another.
    const prior = await gw.findTransfer(group)
    if (prior) {
      await done(prior.id)
      return 'already_paid'
    }
    const attempt = p.attempts + 1
    const t = await gw.createTransfer({
      amountCents: p.net_cents,
      destination: p.stripe_connect_id,
      idempotencyKey: `payout:${p.id}:${attempt}`,
      transferGroup: group,
      description: `Oakwood Pet Care pay for ${p.period_start} to ${p.period_end}`,
      metadata: { payout_id: p.id, walker_id: p.walker_id, period_start: p.period_start },
    })
    if (t.ok) {
      await c.query(`update public.payouts set attempts = $2, last_attempt_at = $3 where id = $1`, [p.id, attempt, now])
      await done(t.transferId)
      return 'paid'
    }
    const retry = attempt < PAYOUT_LIMITS.maxAttempts ? new Date(now.getTime() + PAYOUT_LIMITS.retryAfterHours * 3_600_000) : null
    await c.query(
      `update public.payouts set status = 'failed', attempts = $2, last_attempt_at = $3, next_retry_at = $4, failure_reason = $5 where id = $1`,
      [p.id, attempt, now, retry, `${t.code}: ${t.message}`.slice(0, 500)],
    )
    if (attempt >= PAYOUT_LIMITS.alertAfterAttempts && !p.failure_alerted_at) {
      await raiseAlert(c, payoutFailedAlert(p.id, p.net_cents, attempt, t.message))
      await c.query(`update public.payouts set failure_alerted_at = $2 where id = $1`, [p.id, now])
      alerted = true
    }
    return 'failed'
  })
  if (alerted) await emailPendingAlerts()
  return outcome
}

/** Approved payouts that should be tried now: new ones, held ones whose walker is ready, and failed ones due a retry. */
export async function duePayoutIds(now: Date): Promise<string[]> {
  return withService(async (c) =>
    (
      await c.query(
        `select po.id from public.payouts po join public.walker_profiles w on w.user_id = po.walker_id
          where po.approved_at is not null and po.net_cents > 0
            and (po.status = 'pending'
                 or (po.status::text = 'held' and w.stripe_connect_id is not null and w.payouts_enabled)
                 or (po.status = 'failed' and po.next_retry_at is not null and po.next_retry_at <= $1))
          order by po.period_start, po.created_at`,
        [now],
      )
    ).rows.map((r) => r.id as string),
  )
}

/** The hourly payouts job: build the week when it is due, then send everything due. One payout at a time. */
export async function runPayouts(now: Date, cfg: Config) {
  const built = await buildDuePayouts(now, cfg)
  const tally: Record<PayOutcome, number> = { paid: 0, already_paid: 0, held: 0, failed: 0, skipped: 0 }
  for (const id of await duePayoutIds(now)) tally[await payOne(id, now)]++
  return { built, ...tally }
}
