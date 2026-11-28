import 'server-only'
import { formatCents } from '@opc/core'
import { rpc, withService, withUser, type Tx } from './db'
import { adminAlertAddress, sendMail } from './mail'
import { fileStore } from './storage'
import { payments } from './stripe'

/**
 * WP-6.11 / G6 account deletion and data export, for owners (O-20) and walkers (W-16).
 *
 * Deletion is two steps. Closing (P-18) needs the typed word DELETE and a sign-in within the last 15 minutes;
 * it closes the account at once, removes home access details and dog photos at once, and refunds unused
 * credit to the card. After deletion.eraseAfterDays the nightly job erases personal fields; kept records
 * (orders, payouts, incidents, the audit log) stay with the household or walker id and no names.
 *
 * Export: the person asks, an admin checks it on D-12, and the person downloads a JSON file of their own data
 * while signed in. The link carries no token, so nothing secret is stored or mailed. Home access codes are
 * never in the file, not even encrypted.
 */

export const RECENT_SIGN_IN_MINUTES = 15
export const DELETE_WORD = 'DELETE'

export const BLOCKER_WORDS: Record<string, string> = {
  walk_in_progress: 'A walk is happening right now. Wait until it is finished.',
  upcoming_walks: 'You have walks booked. Cancel them first.',
  active_plan: 'Your plan is still active. Cancel it first; it ends after its minimum term.',
  money_owed: 'A payment did not go through. Settle it first.',
  claimed_shifts: 'You have walks claimed. Release or finish them first.',
  pending_pay: 'Pay is still on its way to you. Wait for your next payout.',
  admin_account: 'Admin accounts are closed by the Oakwood team.',
  not_found: 'We could not find this account.',
}

export type PrivacyState = {
  role: 'owner' | 'walker'
  blockers: string[]
  recentSignIn: boolean
  creditCents: number
  export: { id: string; status: string; requestedAt: Date; expiresAt: Date | null } | null
}

export async function loadPrivacy(uid: string): Promise<PrivacyState> {
  return withUser(uid, async (c) => {
    const p = (await c.query(`select role::text as role, last_sign_in_at from public.profiles where id = $1`, [uid])).rows[0]
    const blockers = ((await c.query(`select public.account_deletion_blockers($1) as b`, [uid])).rows[0].b ?? []) as string[]
    const credit = p.role === 'owner' ? Number((await c.query(`select public.credit_balance(id) as b from public.households where owner_id = $1`, [uid])).rows[0]?.b ?? 0) : 0
    const e = (
      await c.query(
        `select id, status, requested_at, expires_at from public.data_export_requests where user_id = $1 and status in ('requested', 'ready') order by requested_at desc limit 1`,
        [uid],
      )
    ).rows[0]
    return {
      role: p.role,
      blockers,
      recentSignIn: p.last_sign_in_at != null && Date.now() - new Date(p.last_sign_in_at).getTime() <= RECENT_SIGN_IN_MINUTES * 60_000,
      creditCents: credit,
      export: e ? { id: e.id, status: e.status, requestedAt: new Date(e.requested_at), expiresAt: e.expires_at ? new Date(e.expires_at) : null } : null,
    }
  })
}

// ---------- export ----------

export async function requestExport(uid: string): Promise<{ ok: true; id: string; created: boolean } | { ok: false; message: string }> {
  // Service role: the request table has no client write policy; the session was checked by the caller.
  return withService(async (c) => {
    const open = (await c.query(`select id from public.data_export_requests where user_id = $1 and status in ('requested', 'ready')`, [uid])).rows[0]
    if (open) return { ok: true, id: open.id as string, created: false }
    const id = (await c.query(`insert into public.data_export_requests (user_id) values ($1) returning id`, [uid])).rows[0].id as string
    await c.query(`select public.write_audit('data_export_request', 'profile', $1, null, null, null)`, [uid])
    const to = adminAlertAddress()
    if (to) await sendMail({ to, subject: 'A data export is waiting', text: 'Someone asked for a copy of their data. Check and process it on the data requests page.', tag: 'data_export_request' })
    return { ok: true, id, created: true }
  })
}

/** Columns never written to an export: encrypted access fields and internal references. */
const NEVER = ['key_location_enc', 'lockbox_code_enc', 'smart_lock_enc', 'garage_code_enc', 'door_code_enc', 'alarm_info_enc', 'entry_instructions_enc', 'stripe_customer_id', 'stripe_connect_id', 'admin_notes']

async function rows(c: Tx, text: string, args: unknown[]): Promise<unknown[]> {
  return (await c.query(`select coalesce(jsonb_agg(x), '[]'::jsonb) as j from (${text}) x`, args)).rows[0].j
}
async function one(c: Tx, text: string, args: unknown[]): Promise<unknown> {
  return (await c.query(`select to_jsonb(x) as j from (${text}) x limit 1`, args)).rows[0]?.j ?? null
}

/**
 * The person's own data as JSON. Only rows that are theirs, and only their side of each: walk records name
 * no walker (for owners) and no household or dog (for walkers); messages are the ones they wrote.
 */
export async function buildExport(uid: string): Promise<Record<string, unknown>> {
  return withService(async (c) => {
    const profile = (await one(c, `select id, role, first_name, last_name, email, phone, status, created_at from public.profiles where id = $1`, [uid])) as { role: string } | null
    if (!profile) throw new Error('not found')
    const out: Record<string, unknown> = {
      about: 'Your data from Oakwood Pet Care. Door, lockbox and alarm codes are never included in this file.',
      generated_at: new Date().toISOString(),
      profile,
      notification_settings: await one(c, `select push_enabled, sms_enabled, email_enabled, muted_kinds from public.notification_settings where user_id = $1`, [uid]),
      messages_you_sent: await rows(c, `select body, created_at from public.chat_messages where sender_id = $1 order by created_at`, [uid]),
      support: await rows(
        c,
        `select t.topic, t.subject, t.status, t.created_at,
                (select coalesce(jsonb_agg(jsonb_build_object('from', case when m.sender = 'user' then 'you' else 'Oakwood' end, 'body', m.body, 'at', m.created_at) order by m.created_at), '[]')
                   from public.support_messages m where m.ticket_id = t.id and m.sender <> 'internal_note') as messages
           from public.support_tickets t where t.user_id = $1 order by t.created_at`,
        [uid],
      ),
    }
    if (profile.role === 'owner') {
      const hh = (await c.query(`select id from public.households where owner_id = $1`, [uid])).rows[0]?.id as string | undefined
      out.household = await one(c, `select * from public.households where id = $1`, [hh])
      out.home_access = await one(
        c,
        `select method, parking_notes, pet_location_in_home, leash_location, waste_bags_location, water_food_location, other_pets_notes, access_tested_at from public.home_access where household_id = $1`,
        [hh],
      )
      out.dogs = await rows(c, `select * from public.dogs where household_id = $1 order by created_at`, [hh])
      out.dog_files = await rows(c, `select f.dog_id, f.kind, f.created_at from public.dog_files f join public.dogs d on d.id = f.dog_id where d.household_id = $1 order by f.created_at`, [hh])
      out.plans = await rows(c, `select id, status, started_at, min_end_at, paused_until, cancelled_at, ends_at, paid_through from public.plans where household_id = $1 order by started_at`, [hh])
      out.orders = await rows(
        c,
        `select o.id, o.kind, o.status, o.description, o.amount_cents, o.card_cents, o.credit_applied_cents, o.created_at,
                (select coalesce(jsonb_agg(jsonb_build_object('description', l.description, 'amount_cents', l.amount_cents)), '[]') from public.order_lines l where l.order_id = o.id) as lines,
                (select coalesce(jsonb_agg(jsonb_build_object('amount_cents', r.amount_cents, 'reason', r.reason, 'at', r.created_at)), '[]') from public.refunds r where r.order_id = o.id) as refunds
           from public.orders o where o.household_id = $1 order by o.created_at`,
        [hh],
      )
      out.credit = await rows(c, `select delta_cents, reason, note, created_at from public.credit_ledger where household_id = $1 order by created_at`, [hh])
      out.walks = await rows(
        c,
        `select s.id, sv.name as service, s.scheduled_start, s.duration_min, s.state, s.customer_price_cents as price_cents, s.arrived_at, s.completed_at,
                s.cancelled_at, s.owner_note, ws.distance_m, ws.duration_s,
                (select coalesce(jsonb_agg(jsonb_build_object('kind', u.kind, 'note', u.note, 'at', u.created_at) order by u.created_at), '[]') from public.walk_updates u where u.shift_id = s.id) as updates
           from public.shifts s join public.services sv on sv.id = s.service_id left join public.walk_summaries ws on ws.shift_id = s.id
          where s.household_id = $1 order by s.scheduled_start`,
        [hh],
      )
      out.ratings_you_gave = await rows(c, `select shift_id, stars, tags, private_note, created_at from public.walker_ratings where owner_id = $1 order by created_at`, [uid])
    } else {
      out.walker_profile = await one(
        c,
        `select bio, approved_at, background_check_date, agreement_version, agreement_signed_at, agreement_signed_name, agreement_signed_ip,
                training_completed_at, training_version, payouts_enabled, max_dogs, max_size_class, paused, home_lat, home_lng
           from public.walker_profiles where user_id = $1`,
        [uid],
      )
      out.availability = await rows(c, `select * from public.availability where walker_id = $1`, [uid])
      out.auto_book = await one(c, `select * from public.auto_book_rules where walker_id = $1`, [uid])
      out.walks = await rows(
        c,
        `select s.id, sv.name as service, s.scheduled_start, s.duration_min, s.state, s.claimed_at, s.locked_pay_cents, s.locked_rate_cents_per_hr,
                s.arrived_at, s.completed_at, s.manual_arrival, ws.distance_m, ws.duration_s
           from public.shifts s join public.services sv on sv.id = s.service_id left join public.walk_summaries ws on ws.shift_id = s.id
          where s.walker_id = $1 order by s.scheduled_start`,
        [uid],
      )
      out.ratings_received = await rows(c, `select shift_id, stars, tags, created_at from public.walker_ratings where walker_id = $1 order by created_at`, [uid])
      out.pay_lines = await rows(c, `select shift_id, kind, pay_cents, deduction_cents, earned_on, payout_id from public.payout_lines where walker_id = $1 order by earned_on`, [uid])
      out.payouts = await rows(
        c,
        `select id, period_start, period_end, gross_cents, deduction_cents, carry_in_cents, carry_out_cents, net_cents, status, paid_at from public.payouts where walker_id = $1 order by period_start`,
        [uid],
      )
      out.deductions = await rows(c, `select shift_id, amount_cents, reason, waived_at, waived_reason, created_at from public.deductions where walker_id = $1 order by created_at`, [uid])
      out.strikes = await rows(c, `select shift_id, kind, created_at, expires_at, voided_at, void_reason from public.strikes where walker_id = $1 order by created_at`, [uid])
      out.daily_stats = await rows(c, `select * from public.walker_stats_daily where walker_id = $1 order by date`, [uid])
    }
    return strip(out) as Record<string, unknown>
  })
}

/** Drops the never-export columns at any depth. */
function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip)
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) if (!NEVER.includes(k) && !k.endsWith('_enc')) o[k] = strip(x)
    return o
  }
  return v
}

/** The download: only the person's own ready request, while it has not expired. Marks it downloaded. */
export async function downloadExport(uid: string, requestId: string): Promise<Record<string, unknown> | null> {
  const ok = await withService(async (c) => {
    const r = (
      await c.query(
        `update public.data_export_requests set status = 'downloaded', downloaded_at = now()
          where id = $1 and user_id = $2 and status in ('ready', 'downloaded') and expires_at > now() returning id`,
        [requestId, uid],
      )
    ).rowCount
    return (r ?? 0) > 0
  })
  return ok ? buildExport(uid) : null
}

// ---------- deletion ----------

export type CloseResult = { ok: true; refundedCents: number; refundTask: boolean } | { ok: false; code: 'CONFIRM' | 'REAUTH' | 'BLOCKED' | 'NOT_FOUND'; message: string; blockers?: string[] }

/**
 * P-18 close account. The caller has checked the session; this checks the typed word, the recent sign-in and
 * the blockers, then closes the account, removes photos from storage and refunds unused credit.
 */
export async function closeAccount(uid: string, typed: string, reason: string | null): Promise<CloseResult> {
  if (typed.trim() !== DELETE_WORD) return { ok: false, code: 'CONFIRM', message: `Type ${DELETE_WORD} in capitals to confirm.` }
  const fresh = await withService(
    async (c) => (await c.query(`select last_sign_in_at > now() - make_interval(mins => $2) as ok from public.profiles where id = $1`, [uid, RECENT_SIGN_IN_MINUTES])).rows[0]?.ok === true,
  )
  if (!fresh) return { ok: false, code: 'REAUTH', message: 'For your safety, sign in again, then close your account within 15 minutes.' }
  // Refund first, while the household and its orders still read normally; it records itself in the ledger.
  const refund = await refundUnusedCredit(uid)
  const r = await withService((c) => rpc<{ request_id: string; photo_paths: string[] }>(c, 'system_close_account', [uid, reason]))
  if (!r.ok) {
    if (r.code === 'BLOCKED') {
      const blockers = r.message.split(',')
      return { ok: false, code: 'BLOCKED', message: blockers.map((b) => BLOCKER_WORDS[b] ?? b).join(' '), blockers }
    }
    return { ok: false, code: 'NOT_FOUND', message: 'We could not find this account.' }
  }
  if (refund.cents) await withService((c) => c.query(`update public.deletion_requests set refund_cents = $2 where id = $1`, [r.data.request_id, refund.cents]))
  await removeFiles(r.data.photo_paths)
  return { ok: true, refundedCents: refund.cents, refundTask: refund.task }
}

/**
 * E9 step 7: unused credit goes back to the card, against the household's most recent card charges.
 * What cannot be refunded that way (no card charge left to refund) becomes an admin task.
 * Runs only when nothing blocks the close, so a refused close never refunds.
 */
async function refundUnusedCredit(uid: string): Promise<{ cents: number; task: boolean }> {
  return withService(async (c) => {
    const h = (await c.query(`select id from public.households where owner_id = $1`, [uid])).rows[0]
    if (!h) return { cents: 0, task: false }
    const blockers = (await c.query(`select public.account_deletion_blockers($1) as b`, [uid])).rows[0].b as string[]
    if (blockers.length) return { cents: 0, task: false }
    await c.query(`select pg_advisory_xact_lock(hashtextextended('credit:' || $1::text, 0))`, [h.id])
    let left = Number((await c.query(`select public.credit_balance($1) as b`, [h.id])).rows[0].b ?? 0)
    if (left <= 0) return { cents: 0, task: false }
    const orders = (
      await c.query(
        `select o.id, o.stripe_payment_intent_id, o.card_cents - coalesce((select sum(amount_cents) from public.refunds r where r.order_id = o.id), 0) as refundable
           from public.orders o where o.household_id = $1 and o.status in ('paid', 'partially_refunded') and o.stripe_payment_intent_id is not null
          order by o.created_at desc`,
        [h.id],
      )
    ).rows
    let refunded = 0
    for (const o of orders) {
      if (left <= 0) break
      const amount = Math.min(left, Number(o.refundable))
      if (amount <= 0) continue
      const re = await payments().refund({ paymentIntentId: o.stripe_payment_intent_id, amountCents: amount, idempotencyKey: `close:${uid}:${o.id}` })
      await c.query(`insert into public.refunds (order_id, amount_cents, reason, stripe_refund_id) values ($1, $2, 'Unused credit refunded when the account closed', $3)`, [o.id, amount, re.id])
      await c.query(`select public.grant_credit($1, $2, 'account_close_refund', null, $3, 'Refunded to the card when the account closed', null)`, [h.id, -amount, o.id])
      left -= amount
      refunded += amount
    }
    if (left > 0) {
      await c.query(`insert into public.admin_tasks (kind, household_id, note) values ('credit_refund', $1, $2)`, [
        h.id,
        `Refund ${formatCents(left)} of unused credit by hand: the account closed and no card charge was left to refund it against`,
      ])
    }
    return { cents: refunded, task: left > 0 }
  })
}

async function removeFiles(paths: string[]): Promise<void> {
  if (!paths.length) return
  try {
    await fileStore().remove(paths)
  } catch (e) {
    // The database rows are gone; a file left in storage is unreachable. Log it for the admin to clear.
    console.error('[privacy] could not remove files', (e as Error).message)
  }
}

/**
 * Erase one confirmed request whose waiting period has ended. The address is read before the erase, used once for
 * the goodbye email and not kept. Used by the nightly job and by D-12 "Erase now".
 */
export async function eraseOne(requestId: string): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const d = await withService(
    async (c) =>
      (await c.query(`select p.email, p.first_name from public.deletion_requests r join public.profiles p on p.id = r.user_id where r.id = $1`, [requestId])).rows[0] as
        | { email: string | null; first_name: string | null }
        | undefined,
  )
  if (!d) return { ok: false, code: 'NOT_FOUND', message: 'Request not found' }
  const r = await withService((c) => rpc<{ file_paths: string[] }>(c, 'system_erase_account', [requestId]))
  if (!r.ok) return r
  await removeFiles(r.data.file_paths)
  if (d.email) {
    await sendMail({
      to: d.email,
      subject: 'Your Oakwood Pet Care account is deleted',
      text: `Hello${d.first_name ? ` ${d.first_name}` : ''},\n\nYour account and personal details are now deleted. We keep payment and safety records without your name, as the law asks.\n\nThank you for walking with us.\nOakwood Pet Care`,
      tag: 'account_erased',
    })
  }
  return { ok: true }
}

/** The nightly erase job: every confirmed request past its waiting period with no hold. */
export async function runErasures(now: Date = new Date()): Promise<{ erased: number; held: number; exportsExpired: number }> {
  const due = await withService(
    async (c) =>
      (
        await c.query(
          `select r.id from public.deletion_requests r where r.completed_at is null and r.confirmed_at is not null and r.erase_after <= $1 order by r.erase_after`,
          [now],
        )
      ).rows.map((r) => r.id as string),
  )
  let erased = 0
  let held = 0
  for (const id of due) {
    const r = await eraseOne(id)
    if (r.ok) erased++
    else if (r.code === 'HELD') held++
  }
  const exportsExpired = await withService(
    async (c) => (await c.query(`update public.data_export_requests set status = 'expired' where status in ('ready', 'downloaded') and expires_at <= $1`, [now])).rowCount ?? 0,
  )
  return { erased, held, exportsExpired }
}
