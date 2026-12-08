import 'server-only'
import { formatClock, formatShortDate, notifications, renderNotification, TZ, type NotificationKind } from '@opc/core'
import { renderEmail, type EmailData, type EmailKind, type RenderedEmail } from '@/emails'
import { withService, type Tx } from './db'
import { env } from './env'
import { dogList } from './format'
import { adminAlertAddress, sendMail, type Mail } from './mail'
import { INTAKE_STEPS } from './owner'
import { intakePosition } from '@opc/core/schemas'
import { pushToUser, type PushSender } from './push'

/**
 * The notification dispatcher (WP-2.12). SQL functions and server steps write `notification_outbox` rows; this
 * reads the pending ones, renders the copy (packages/core/notifyText.ts for catalog text, src/emails for the
 * branded emails), sends email through sendMail, adds the in-app notification, and marks each row.
 *
 * - Each row is leased before sending (send_after moves 10 minutes out and attempts goes up), so two runs never
 *   send the same row, and a run that dies mid-way is retried after the lease.
 * - A failed send retries with backoff (2, 4, 8, 16 minutes) and is marked failed after MAX_ATTEMPTS.
 * - notification_settings are honoured: email off or a muted kind stops the email, except urgent walk updates and
 *   account security mail, which always go. The in-app notification is always written.
 * - Quiet hours (O-15, America/New_York) hold a row until they end; urgent and required kinds still go.
 * - Push goes to the walker app (lib/push.ts, a fake without EXPO_ACCESS_TOKEN) once a row is finished, for kinds
 *   with a push channel, unless the user turned push off or muted the kind. SMS to users is a later phase.
 */

export const MAX_ATTEMPTS = 5
const LEASE_MINUTES = 10

/** Walk-day updates an owner cannot turn off (O-15). */
export const URGENT_KINDS: ReadonlySet<string> = new Set(['walker_no_show', 'unclaimed_notice', 'unclaimed_cancelled', 'weather_hold', 'incident_owner_update', 'shift_released'])
/** Account security mail, sent whatever the settings. */
const REQUIRED_KINDS: ReadonlySet<string> = new Set(['verify_email', 'deletion_confirm', 'data_export_ready'])

/** Outbox kinds with their own branded template (not in the section J catalog, or richer than it). */
const TEMPLATE_KINDS: Record<string, { title: string; inApp: boolean }> = {
  welcome: { title: 'Welcome to Oakwood Pet Care', inApp: true },
  verify_email: { title: 'Confirm your email', inApp: false },
  intake_reminder: { title: "Finish your dog's profile", inApp: true },
  receipt: { title: 'Receipt', inApp: true },
  payment_failed: { title: 'Payment failed', inApp: true },
  plan_paused: { title: 'Plan paused', inApp: true },
  plan_cancelling: { title: 'Plan ending', inApp: true },
  meet_greet_confirmed: { title: 'Meet and greet set', inApp: true },
  walker_approved: { title: 'You are approved', inApp: true },
}

export type OutboxRow = { id: number; user_id: string | null; audience: 'user' | 'admins' | 'oncall'; kind: string; data: Record<string, unknown>; attempts: number }
type Recipient = { email: string | null; firstName: string | null; role: string | null; userId: string | null; emailOn: boolean; muted: string[]; quietUntil: Date | null }
type Outcome = { status: 'sent' | 'skipped' | 'retry' | 'hold'; error?: string; inApp?: { title: string; body: string } | null; emailStatus: string; until?: Date; pushStatus?: string }

export type Sender = (m: Mail) => Promise<{ ok: boolean; id?: string }>
export type DispatchResult = { picked: number; sent: number; skipped: number; retrying: number; failed: number; held: number }

const isCatalog = (k: string): k is NotificationKind => k in notifications
const site = () => env().SITE_URL
const dayWord = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long' }).format(d)
const longWhen = (d: Date) => `${dayWord(d)}, ${new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }).format(d)} at ${formatClock(d)}`
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined)
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

/** Catalog placeholders filled from the row's data and, when it names a shift, the shift itself. */
async function catalogVars(c: Tx, data: Record<string, unknown>) {
  const vars: Record<string, string | number | undefined> = {
    amountCents: num(data.amount_cents),
    hourlyCents: num(data.hourly_cents),
    strikes: num(data.strikes),
    type: str(data.type),
    body: str(data.body),
    start: str(data.start),
    end: str(data.end),
    day: str(data.day),
    time: str(data.time),
    service: str(data.service),
  }
  const shiftId = str(data.shift_id)
  if (shiftId) {
    const s = (
      await c.query(
        `select sh.scheduled_start, sv.name as service, w.first_name as walker,
           coalesce((select array_agg(d.name order by d.name) from public.dogs d where d.id = any (sh.dog_ids)), '{}') as dogs
         from public.shifts sh join public.services sv on sv.id = sh.service_id left join public.profiles w on w.id = sh.walker_id where sh.id = $1`,
        [shiftId],
      )
    ).rows[0]
    if (s) {
      const start = new Date(s.scheduled_start)
      Object.assign(vars, { dog: dogList(s.dogs), day: dayWord(start), time: formatClock(start), service: s.service.toLowerCase(), firstName: str(data.first_name) ?? s.walker ?? undefined })
    }
  }
  return vars
}

/** /app/book opened on the time that came free, with the same service and dogs. */
export function waitlistLink(d: Record<string, unknown>): string {
  const q = new URLSearchParams()
  if (str(d.book_service)) q.set('service', str(d.book_service)!)
  if (str(d.book_date)) q.set('date', str(d.book_date)!)
  if (str(d.book_time)) q.set('time', str(d.book_time)!)
  if (Array.isArray(d.dog_ids)) q.set('dogs', (d.dog_ids as unknown[]).filter((x): x is string => typeof x === 'string').join(','))
  return `/app/book?${q.toString()}`
}

const homeFor = (role: string | null) => (role === 'walker' ? `${site()}/walker` : role === 'admin' ? `${site()}/admin` : `${site()}/app`)

/** The email for this row, or a reason there is none. */
async function buildEmail(c: Tx, row: OutboxRow, to: Recipient): Promise<{ mail: RenderedEmail } | { skip: string }> {
  const d = row.data ?? {}
  const firstName = to.firstName
  const render = <K extends EmailKind>(k: K, data: EmailData[K]) => renderEmail(k, data).then((mail) => ({ mail }))
  switch (row.kind) {
    case 'welcome':
      return to.role === 'owner' ? render('welcome', { firstName, site: site() }) : { skip: 'welcome is for owners' }
    case 'verify_email':
      return str(d.link) ? render('verify_email', { firstName, link: str(d.link)! }) : { skip: 'no link' }
    case 'intake_reminder': {
      const done = (await c.query(`select completed_at from public.intake_progress where household_id = $1`, [str(d.household_id) ?? null])).rows[0]
      if (done?.completed_at) return { skip: 'intake finished' }
      return render('intake_reminder', { firstName, step: intakePosition(num(d.step) ?? 1), steps: INTAKE_STEPS, site: site() })
    }
    case 'receipt': {
      const o = (await c.query(`select * from public.orders where id = $1`, [str(d.order_id) ?? null])).rows[0]
      if (!o) return { skip: 'order not found' }
      const lines = (await c.query(`select description, amount_cents from public.order_lines where order_id = $1 order by created_at, id`, [o.id])).rows
      return render('receipt', {
        firstName,
        date: formatShortDate(new Date(o.created_at)),
        lines: lines.length ? lines.map((l) => ({ label: l.description, cents: l.amount_cents })) : [{ label: 'Order', cents: o.amount_cents + o.discount_cents }],
        promotionCents: o.discount_cents,
        creditCents: o.credit_applied_cents,
        cardCents: o.card_cents,
        totalCents: o.amount_cents,
        receiptUrl: str(d.receipt_url) ?? null,
        site: site(),
      })
    }
    case 'payment_failed': {
      let amount = num(d.amount_cents)
      if (amount == null && str(d.order_id)) {
        const o = (await c.query(`select amount_cents, credit_applied_cents from public.orders where id = $1`, [d.order_id])).rows[0]
        if (o) amount = o.amount_cents - o.credit_applied_cents
      }
      return render('payment_failed', { firstName, amountCents: amount ?? 0, site: site() })
    }
    case 'plan_paused':
      return render('plan_paused', { firstName, site: site() })
    case 'plan_cancelling': {
      let ends = str(d.ends_at)
      if (!ends && str(d.plan_id)) ends = (await c.query(`select ends_at from public.plans where id = $1`, [d.plan_id])).rows[0]?.ends_at?.toISOString()
      if (!ends) return { skip: 'no end date' }
      return render('plan_cancelling', { firstName, endsOn: longWhen(new Date(ends)).replace(/ at .*$/, ''), site: site() })
    }
    case 'meet_greet_confirmed':
      return str(d.at) ? render('meet_greet_confirmed', { firstName, when: longWhen(new Date(str(d.at)!)), site: site() }) : { skip: 'no time' }
    case 'walker_approved':
      return render('walker_approved', { firstName, site: site() })
    case 'support_reply': {
      const m = (
        await c.query(
          `select t.subject, t.id, m.body from public.support_tickets t join public.support_messages m on m.ticket_id = t.id and m.sender = 'admin'
           where t.id = $1 order by m.created_at desc limit 1`,
          [str(d.ticket_id) ?? null],
        )
      ).rows[0]
      if (!m) return { skip: 'no reply to send' }
      return render('support_reply', { firstName, subject: m.subject, ref: `#${m.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`, reply: m.body, link: `${site()}/app/help/contact/${m.id}` })
    }
    case 'data_export_ready': {
      // WP-6.11: the link holds only the request id; the download checks the signed-in session.
      const id = str(d.request_id)
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return { skip: 'no request' }
      const { title, body } = renderNotification('data_export_ready', {})
      return render('notice', { firstName, title, body, link: `${site()}/account/data-export/${id}`, linkLabel: 'Download your data' })
    }
  }
  if (!isCatalog(row.kind)) {
    if (row.audience !== 'user') {
      // Admin alerts outside the catalog (for example unclaimed_alert): a short notice with the row's data.
      const title = row.kind.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())
      const facts = Object.entries(d).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('. ')
      return render('notice', { firstName: null, title, body: facts ? `${facts}.` : 'Open the admin console for details.', link: `${site()}/admin`, linkLabel: 'Open the admin console' })
    }
    return { skip: `unknown kind ${row.kind}` }
  }
  const entry = notifications[row.kind]
  if (row.audience === 'user' && !(entry.channels as readonly string[]).includes('email')) return { skip: 'no email for this kind' }
  const { title, body } = renderNotification(row.kind, await catalogVars(c, d))
  // A waitlisted time opened: the link opens the booking page on that day and time.
  if (row.kind === 'waitlist_open' && to.role === 'owner') {
    return render('notice', { firstName, title, body, link: `${site()}${waitlistLink(d)}`, linkLabel: 'Book this time' })
  }
  // A weather-cancelled walk links the owner straight to the choice page (O-18).
  if (row.kind === 'weather_hold' && to.role === 'owner' && str(d.shift_id)) {
    return render('notice', { firstName, title, body: `${body} Choose a refund or a new time within 24 hours, or keep the credit.`, link: `${site()}/app/walks/${str(d.shift_id)}/hold`, linkLabel: 'Choose what to do' })
  }
  return render('notice', { firstName, title, body, link: row.audience === 'user' ? homeFor(to.role) : `${site()}/admin`, linkLabel: row.audience === 'user' ? 'Open your account' : 'Open the admin console' })
}

async function inAppCopy(c: Tx, row: OutboxRow): Promise<{ title: string; body: string } | null> {
  if (row.audience !== 'user' || !row.user_id) return null
  if (isCatalog(row.kind)) {
    const { title, body } = renderNotification(row.kind, await catalogVars(c, row.data ?? {}))
    return { title, body }
  }
  const t = TEMPLATE_KINDS[row.kind]
  if (!t?.inApp) return null
  return { title: t.title, body: t.title }
}

async function recipient(c: Tx, row: OutboxRow): Promise<Recipient | null> {
  if (row.audience !== 'user') {
    // On-call SMS is a later phase; until then the escalation goes to the admin alert address too.
    const email = adminAlertAddress()
    return email ? { email, firstName: null, role: 'admin', userId: null, emailOn: true, muted: [], quietUntil: null } : null
  }
  const p = (
    await c.query(
      `select p.id, p.email, p.first_name, p.role::text, p.deleted_at, coalesce(n.email_enabled, true) as email_on, coalesce(n.muted_kinds, '{}') as muted,
              case
                when n.quiet_start is null or n.quiet_start = n.quiet_end then null
                when (case when n.quiet_start < n.quiet_end then l.t >= n.quiet_start and l.t < n.quiet_end
                           else l.t >= n.quiet_start or l.t < n.quiet_end end)
                  then ((l.d + n.quiet_end) + case when n.quiet_end <= l.t then interval '1 day' else interval '0' end) at time zone 'America/New_York'
              end as quiet_until
       from public.profiles p left join public.notification_settings n on n.user_id = p.id
       cross join (select (now() at time zone 'America/New_York')::time as t, (now() at time zone 'America/New_York')::date as d) l
       where p.id = $1`,
      [row.user_id],
    )
  ).rows[0]
  if (!p || p.deleted_at) return null
  return { email: p.email, firstName: p.first_name, role: p.role, userId: p.id, emailOn: p.email_on, muted: p.muted, quietUntil: p.quiet_until ?? null }
}

async function processRow(row: OutboxRow, send: Sender): Promise<Outcome> {
  // Read and render inside a short transaction; send outside it so no lock is held while mail goes out.
  const prep = await withService(async (c): Promise<Outcome | { to: string; mail: RenderedEmail; inApp: Outcome['inApp'] }> => {
    const to = await recipient(c, row)
    if (!to) return { status: 'skipped', error: 'no recipient', emailStatus: 'no_recipient', inApp: null }
    const inApp = await inAppCopy(c, row)
    const always = URGENT_KINDS.has(row.kind) || REQUIRED_KINDS.has(row.kind)
    if (!always && (!to.emailOn || to.muted.includes(row.kind))) return { status: 'skipped', error: 'muted by the user', emailStatus: 'muted', inApp }
    if (!always && to.quietUntil) return { status: 'hold', until: to.quietUntil, emailStatus: 'held', inApp }
    if (!to.email) return { status: 'skipped', error: 'no email address', emailStatus: 'no_address', inApp }
    const built = await buildEmail(c, row, to)
    if ('skip' in built) return { status: 'skipped', error: built.skip, emailStatus: 'not_sent', inApp }
    return { to: to.email, mail: built.mail, inApp }
  })
  if ('status' in prep) return prep
  const r = await send({ to: prep.to, subject: prep.mail.subject, text: prep.mail.text, html: prep.mail.html, tag: row.kind })
  return r.ok ? { status: 'sent', emailStatus: 'sent', inApp: prep.inApp } : { status: 'retry', error: 'email send failed', emailStatus: 'failed', inApp: prep.inApp }
}

/** Lease up to `limit` due rows. Service role: the outbox is system data. */
async function lease(limit: number): Promise<OutboxRow[]> {
  return withService(
    async (c) =>
      (
        await c.query(
          `with due as (
             select id from public.notification_outbox where processed_at is null and send_after <= now()
             order by send_after, id limit $1 for update skip locked)
           update public.notification_outbox o set send_after = now() + make_interval(mins => $2), attempts = o.attempts + 1
           from due where o.id = due.id
           returning o.id, o.user_id, o.audience, o.kind, o.data, o.attempts`,
          [limit, LEASE_MINUTES],
        )
      ).rows.map((r) => ({ ...r, id: Number(r.id) })),
  )
}

async function mark(row: OutboxRow, out: Outcome): Promise<'sent' | 'skipped' | 'retrying' | 'failed' | 'held'> {
  if (out.status === 'hold') {
    // Quiet hours: back to pending until they end. The lease does not count as an attempt.
    await withService((c) =>
      c.query(`update public.notification_outbox set status = 'pending', send_after = $2, attempts = greatest(attempts - 1, 0) where id = $1`, [row.id, out.until]),
    )
    return 'held'
  }
  const giveUp = out.status === 'retry' && row.attempts >= MAX_ATTEMPTS
  const final = out.status !== 'retry' || giveUp
  await withService(async (c) => {
    if (out.status === 'sent') {
      await c.query(`update public.notification_outbox set status = 'sent', processed_at = now(), sent_at = now(), error = null where id = $1`, [row.id])
    } else if (out.status === 'skipped') {
      await c.query(`update public.notification_outbox set status = 'skipped', processed_at = now(), error = $2 where id = $1`, [row.id, out.error ?? null])
    } else if (giveUp) {
      await c.query(`update public.notification_outbox set status = 'failed', processed_at = now(), error = $2 where id = $1`, [row.id, out.error ?? 'failed'])
    } else {
      await c.query(`update public.notification_outbox set status = 'pending', error = $2, send_after = now() + make_interval(mins => $3) where id = $1`, [
        row.id,
        out.error ?? 'failed',
        2 ** row.attempts,
      ])
    }
    // The in-app list gets every user notification once, when the row is finished.
    if (final && out.inApp && row.user_id) {
      await c.query(
        `insert into public.notifications (user_id, kind, title, body, data, email_status, push_status, sms_status)
         values ($1, $2, $3, $4, $5, $6, $7, 'not_configured')`,
        [row.user_id, row.kind, out.inApp.title, out.inApp.body, { ...(row.data ?? {}), outbox_id: row.id }, giveUp ? 'failed' : out.emailStatus, out.pushStatus ?? 'not_configured'],
      )
    }
  })
  return out.status === 'sent' ? 'sent' : out.status === 'skipped' ? 'skipped' : giveUp ? 'failed' : 'retrying'
}

/** Send what is due. Rows run one at a time so each mark matches what was sent. */
/** Push for a finished row: once, never on a retry, and never for a kind without a push channel. */
async function pushRow(row: OutboxRow, out: Outcome, sender?: PushSender): Promise<string> {
  if (!row.user_id || !out.inApp || !isCatalog(row.kind) || !(notifications[row.kind].channels as readonly string[]).includes('push')) return 'not_configured'
  const always = URGENT_KINDS.has(row.kind) || REQUIRED_KINDS.has(row.kind)
  const pref = await withService(
    async (c) =>
      (await c.query(`select push_enabled, muted_kinds from public.notification_settings where user_id = $1`, [row.user_id])).rows[0] as
        | { push_enabled: boolean; muted_kinds: string[] }
        | undefined,
  )
  if (!always && pref && (!pref.push_enabled || pref.muted_kinds.includes(row.kind))) return 'muted'
  try {
    const r = await pushToUser(row.user_id, { title: out.inApp.title, body: out.inApp.body, data: { kind: row.kind, ...(row.data ?? {}) } }, sender)
    return r.sent > 0 ? 'sent' : 'no_device'
  } catch (e) {
    console.error('[notify] push failed', row.id, row.kind, (e as Error).message)
    return 'failed'
  }
}

export async function dispatchOutbox(opts: { limit?: number; send?: Sender; push?: PushSender } = {}): Promise<DispatchResult> {
  const send = opts.send ?? sendMail
  const rows = await lease(Math.min(Math.max(opts.limit ?? 50, 1), 200))
  const res: DispatchResult = { picked: rows.length, sent: 0, skipped: 0, retrying: 0, failed: 0, held: 0 }
  for (const row of rows) {
    let out: Outcome
    try {
      out = await processRow(row, send)
    } catch (e) {
      console.error('[notify] row failed', row.id, row.kind, (e as Error).message)
      out = { status: 'retry', error: (e as Error).message.slice(0, 300), emailStatus: 'failed', inApp: null }
    }
    const final = out.status === 'sent' || out.status === 'skipped' || (out.status === 'retry' && row.attempts >= MAX_ATTEMPTS)
    if (final) out.pushStatus = await pushRow(row, out, opts.push)
    res[await mark(row, out)]++
  }
  return res
}

/**
 * Lifecycle email jobs, run by the same cron: a welcome for each new owner, and one intake reminder for an owner
 * whose intake is unfinished 24 hours after sign-up. The dedupe keys make both once per person. Only recent
 * sign-ups are considered, so turning the job on never mails old accounts.
 */
export async function queueLifecycleEmails(now = new Date()): Promise<{ welcome: number; intakeReminders: number }> {
  return withService(async (c) => {
    const welcome = await c.query(
      `insert into public.notification_outbox (user_id, kind, data, dedupe_key)
       select p.id, 'welcome', '{}'::jsonb, 'welcome:' || p.id
       from public.profiles p
       where p.role = 'owner' and p.deleted_at is null and p.created_at > $1::timestamptz - interval '7 days' and p.created_at <= $1::timestamptz
       on conflict (dedupe_key) do nothing`,
      [now],
    )
    const reminders = await c.query(
      `insert into public.notification_outbox (user_id, kind, data, dedupe_key)
       select p.id, 'intake_reminder', jsonb_build_object('household_id', h.id, 'step', coalesce(i.step, 1)), 'intake-reminder:' || h.id
       from public.households h
       join public.profiles p on p.id = h.owner_id
       left join public.intake_progress i on i.household_id = h.id
       where p.role = 'owner' and p.status = 'active' and p.deleted_at is null and i.completed_at is null
         and p.created_at <= $1::timestamptz - interval '24 hours' and p.created_at > $1::timestamptz - interval '14 days'
       on conflict (dedupe_key) do nothing`,
      [now],
    )
    return { welcome: welcome.rowCount ?? 0, intakeReminders: reminders.rowCount ?? 0 }
  })
}
