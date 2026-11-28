import 'server-only'
import { withService, withUser, type Tx } from './db'
import { siteUrl } from './site'
import { payments, type ConnectAccount } from './stripe'

/**
 * WP-6.1 Stripe Connect onboarding. Each walker gets one Express account (test mode only, through the
 * adapter in lib/stripe.ts). Stripe hosts the form for identity, tax details and the bank account, so we
 * never see or store any of it; we keep only the account id and whether payouts are on.
 *
 * The connect fields are server-set (protect_walker_fields), so every write here runs under the service role.
 */

export type PayoutAccount = {
  connected: boolean
  accountId: string | null
  detailsSubmitted: boolean
  payoutsEnabled: boolean
  requirementsDue: string[]
  updatedAt: Date | null
}

export type PayoutAccountStatus = 'not_started' | 'in_progress' | 'needs_details' | 'ready'

export function payoutAccountStatus(a: PayoutAccount): PayoutAccountStatus {
  if (a.payoutsEnabled) return 'ready'
  if (!a.connected) return 'not_started'
  return a.detailsSubmitted ? 'needs_details' : 'in_progress'
}

export const PAYOUT_STATUS_WORDS: Record<PayoutAccountStatus, string> = {
  not_started: 'Not set up yet',
  in_progress: 'Started, not finished',
  needs_details: 'Stripe needs a few more details',
  ready: 'Ready for payouts',
}

async function read(c: Tx, uid: string): Promise<PayoutAccount | null> {
  const r = (
    await c.query(
      `select stripe_connect_id, stripe_details_submitted, payouts_enabled, stripe_requirements_due, connect_updated_at
         from public.walker_profiles where user_id = $1`,
      [uid],
    )
  ).rows[0]
  if (!r) return null
  return {
    connected: r.stripe_connect_id != null,
    accountId: r.stripe_connect_id,
    detailsSubmitted: r.stripe_details_submitted,
    payoutsEnabled: r.payouts_enabled,
    requirementsDue: r.stripe_requirements_due ?? [],
    updatedAt: r.connect_updated_at,
  }
}

/** The walker's own account, read under their session. */
export async function loadPayoutAccount(uid: string): Promise<PayoutAccount | null> {
  return withUser(uid, (c) => read(c, uid))
}

/** Writes what Stripe says about an account. Used by the return page; the webhook does the same in payments.ts. */
export async function applyAccount(c: Tx, a: ConnectAccount): Promise<boolean> {
  const r = await c.query(
    `update public.walker_profiles
        set stripe_details_submitted = $2, payouts_enabled = $3, stripe_requirements_due = $4::text[],
            payouts_enabled_at = case when $3 then coalesce(payouts_enabled_at, now()) else payouts_enabled_at end,
            connect_updated_at = now()
      where stripe_connect_id = $1`,
    [a.id, a.detailsSubmitted, a.payoutsEnabled, a.requirementsDue],
  )
  return (r.rowCount ?? 0) > 0
}

/**
 * Creates the Express account the first time, then a fresh one-time onboarding link. Stripe's links expire
 * in minutes, so we make a new one on every press and never store it.
 */
export async function startPayoutOnboarding(uid: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const gw = payments()
  const acct = await withService(async (c) => {
    // One account per walker even if the button is pressed twice at once.
    await c.query(`select pg_advisory_xact_lock(hashtextextended('connect:' || $1::text, 0))`, [uid])
    const w = (
      await c.query(
        `select w.stripe_connect_id, p.email, p.status from public.walker_profiles w join public.profiles p on p.id = w.user_id where w.user_id = $1`,
        [uid],
      )
    ).rows[0] as { stripe_connect_id: string | null; email: string | null; status: string } | undefined
    if (!w) return null
    if (w.stripe_connect_id) return w.stripe_connect_id
    const { id } = await gw.createConnectAccount({ walkerId: uid, email: w.email })
    await c.query(`update public.walker_profiles set stripe_connect_id = $2, connect_updated_at = now() where user_id = $1`, [uid, id])
    await c.query(`select public.write_audit('payout_account_create', 'walker', $1, null, null, null)`, [uid])
    return id
  })
  if (!acct) return { ok: false, message: 'We could not find your walker profile.' }
  const base = siteUrl()
  const link = await gw.createAccountLink({ accountId: acct, refreshUrl: `${base}/walker/payout?refresh=1`, returnUrl: `${base}/walker/payout?return=1` })
  return { ok: true, url: link.url }
}

/** After Stripe sends the walker back: read the account fresh, so the page is right even before the webhook. */
export async function syncPayoutAccount(uid: string): Promise<PayoutAccount | null> {
  const id = await withService(async (c) => {
    const r = (await c.query(`select stripe_connect_id from public.walker_profiles where user_id = $1`, [uid])).rows[0]
    return (r?.stripe_connect_id as string | null) ?? null
  })
  if (id) {
    const a = await payments().retrieveAccount(id)
    await withService((c) => applyAccount(c, a))
  }
  return loadPayoutAccount(uid)
}
