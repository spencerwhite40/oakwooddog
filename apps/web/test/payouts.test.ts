import { beforeAll, describe, expect, it } from 'vitest'
import { deduction, doneWalk, fd, redirectOf, signInAs } from './phase6.fixtures'
import { approvedWalker, createUser, ownerWithDog, refused, rpc, sql, as } from '../../../packages/db/test/helpers'

// WP-6.1 Stripe Connect onboarding and WP-6.2 / 6.3 weekly payouts and statements, all on the Stripe fake.

const { zonedToUtc } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { fakeStripe } = await import('@/lib/stripe')
const { runPayouts, payOne, buildPayouts, buildDuePayouts } = await import('@/lib/payouts')
const { loadPayoutAccount, payoutAccountStatus } = await import('@/lib/walkerPayout')
const { loadStatement, statementCsv, listMyPayouts } = await import('@/lib/walkerStatements')
const { devOutbox, clearDevOutbox } = await import('@/lib/mail')
const actions = await import('@/server/walkerPayoutActions')
const { POST: webhook } = await import('@/app/api/stripe/webhook/route')
const { GET: statementRoute } = await import('@/app/walker/earnings/payouts/[id]/statement/route')

const stripe = fakeStripe()
let home: Awaited<ReturnType<typeof ownerWithDog>>
let admin: string

/** A walker whose Express account is set up and ready, through the same fake calls the app uses. */
async function readyWalker(first: string) {
  const w = await approvedWalker(first)
  const { id } = await stripe.createConnectAccount({ walkerId: w, email: null })
  stripe.completeOnboarding(id)
  await sql(`update public.walker_profiles set stripe_connect_id = $2, payouts_enabled = true, stripe_details_submitted = true where user_id = $1`, [w, id])
  return { w, acct: id }
}
const payoutsOf = async (walker: string) =>
  (await sql(`select id, period_start::text as period_start, status::text as status, gross_cents, deduction_cents, carry_in_cents, carry_out_cents, net_cents, attempts, stripe_transfer_id, next_retry_at from public.payouts where walker_id = $1 order by period_start`, [walker])).rows
const transfersTo = (acct: string) => [...stripe.transfers.values()].filter((t) => t.destination === acct)
const approve = (period: string) => rpc(admin, 'admin_approve_payouts', [period])
/** Monday of a pay week, 10:00 local: past the 09:00 build time. */
const mondayTen = (day: string) => zonedToUtc(day, '10:00')

beforeAll(async () => {
  home = await ownerWithDog('PayOwner')
  admin = await createUser('admin', 'Ada')
})

describe('Stripe Connect onboarding (WP-6.1)', () => {
  it('creates one Express account, sends the walker to onboarding, and turns payouts on when it completes', async () => {
    const w = await approvedWalker('Connie')
    signInAs(w)
    expect(payoutAccountStatus((await loadPayoutAccount(w))!)).toBe('not_started')

    const to = await redirectOf(actions.startPayoutSetupAction())
    expect(to).toMatch(/\/walker\/payout\/test-onboarding\?account=acct_fake_/)
    const acct = decodeURIComponent(new URL(to!).searchParams.get('account')!)
    const row = (await sql(`select stripe_connect_id, payouts_enabled from public.walker_profiles where user_id = $1`, [w])).rows[0]
    expect(row).toEqual({ stripe_connect_id: acct, payouts_enabled: false })
    expect(payoutAccountStatus((await loadPayoutAccount(w))!)).toBe('in_progress')

    // Pressing again reuses the account and only makes a fresh link.
    expect(await redirectOf(actions.startPayoutSetupAction())).toContain(encodeURIComponent(acct))
    expect([...stripe.accounts.values()].filter((a) => a.walkerId === w)).toHaveLength(1)

    // Someone else's account id is refused.
    expect(await redirectOf(actions.finishTestOnboardingAction(fd({ account: 'acct_fake_not_mine', outcome: 'complete' })))).toBe('/walker/payout?error=test')

    expect(await redirectOf(actions.finishTestOnboardingAction(fd({ account: acct, outcome: 'complete' })))).toBe('/walker/payout?return=1')
    const done = (await sql(`select payouts_enabled, stripe_details_submitted, stripe_requirements_due, payouts_enabled_at from public.walker_profiles where user_id = $1`, [w])).rows[0]
    expect(done).toMatchObject({ payouts_enabled: true, stripe_details_submitted: true, stripe_requirements_due: [] })
    expect(done.payouts_enabled_at).not.toBeNull()
    expect(payoutAccountStatus((await loadPayoutAccount(w))!)).toBe('ready')
    expect((await sql(`select count(*)::int n from public.webhook_events where type = 'account.updated'`)).rows[0].n).toBeGreaterThan(0)
    expect((await sql(`select action from public.audit_log where entity_id = $1 and action = 'payout_account_create'`, [w])).rows).toHaveLength(1)
  })

  it('applies account.updated from the signed webhook, including a requirement coming due', async () => {
    const w = await approvedWalker('Webb')
    const { id } = await stripe.createConnectAccount({ walkerId: w, email: null })
    await sql(`update public.walker_profiles set stripe_connect_id = $2 where user_id = $1`, [w, id])
    const { body, header } = stripe.signed(stripe.completeOnboarding(id, false))
    const res = await webhook(new Request('http://x/api/stripe/webhook', { method: 'POST', body, headers: { 'stripe-signature': header } }))
    expect(await res.json()).toMatchObject({ handled: 'account_updated' })
    const a = (await loadPayoutAccount(w))!
    expect(a).toMatchObject({ detailsSubmitted: true, payoutsEnabled: false, requirementsDue: ['external_account'] })
    expect(payoutAccountStatus(a)).toBe('needs_details')
  })

  it('walkers cannot switch payouts on themselves', async () => {
    const w = await approvedWalker('Sneaky')
    await refused(as(w, (c) => c.query(`update public.walker_profiles set payouts_enabled = true where user_id = $1`, [w])))
    await refused(as(w, (c) => c.query(`update public.walker_profiles set stripe_connect_id = 'acct_x' where user_id = $1`, [w])))
  })
})

describe('weekly payouts (WP-6.2)', () => {
  // Week of Monday 2 March 2026 to Sunday 8 March.
  const P = '2026-03-02'
  let a: { w: string; acct: string }
  let ids: string[] = []

  beforeAll(async () => {
    a = await readyWalker('Ava')
    ids = [
      await doneWalk(a.w, home, { day: '2026-03-02', payCents: 1167 }),
      await doneWalk(a.w, home, { day: '2026-03-04', payCents: 2167, service: 'walk60', durationMin: 60 }),
      await doneWalk(a.w, home, { day: '2026-03-08', payCents: 701 }),
    ]
    // Earned the next Monday: belongs to the next payout.
    await doneWalk(a.w, home, { day: '2026-03-09', payCents: 999 })
    await deduction(a.w, '2026-03-05', 500, 'late_cancel')
  })

  it('does nothing before Monday 09:00 local', async () => {
    const cfg = await getConfig()
    expect(await buildDuePayouts(zonedToUtc('2026-03-09', '08:59'), cfg)).toBeNull()
    expect(await payoutsOf(a.w)).toEqual([])
  })

  it('a seeded week reconciles to the cent, waits for approval, then pays once', async () => {
    const cfg = await getConfig()
    const first = await runPayouts(mondayTen('2026-03-09'), cfg)
    expect(first.built).toMatchObject({ periodStart: P })
    expect(first.paid).toBe(0) // not approved yet
    const [p] = await payoutsOf(a.w)
    expect(p).toMatchObject({ period_start: P, status: 'pending', gross_cents: 1167 + 2167 + 701, deduction_cents: 500, carry_in_cents: 0, net_cents: 3535 })
    const lines = (await sql(`select kind::text as kind, pay_cents, deduction_cents from public.payout_lines where payout_id = $1`, [p.id])).rows
    expect(lines.filter((l) => l.kind === 'shift')).toHaveLength(3)
    expect(lines.reduce((t, l) => t + l.pay_cents - l.deduction_cents, 0)).toBe(3535)
    expect((await sql(`select payout_id from public.deductions where walker_id = $1`, [a.w])).rows[0].payout_id).toBe(p.id)

    // Only an admin approves.
    expect(await rpc(a.w, 'admin_approve_payouts', [P])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await approve(P)).toMatchObject({ ok: true })
    const second = await runPayouts(mondayTen('2026-03-09'), cfg)
    expect(second.paid).toBeGreaterThanOrEqual(1)
    const [paid] = await payoutsOf(a.w)
    expect(paid).toMatchObject({ status: 'paid', net_cents: 3535, attempts: 1 })
    expect(transfersTo(a.acct)).toEqual([expect.objectContaining({ amount: 3535, group: `payout_${p.id}` })])
    expect(paid.stripe_transfer_id).toBe(transfersTo(a.acct)[0]!.id)
    expect((await sql(`select data from public.notification_outbox where user_id = $1 and kind = 'payout_sent'`, [a.w])).rows[0].data).toMatchObject({ amountCents: 3535 })

    // A second run (and a second build) pays nothing more.
    const third = await runPayouts(mondayTen('2026-03-09'), cfg)
    expect(third.built).toMatchObject({ created: 0 })
    expect(transfersTo(a.acct)).toHaveLength(1)
    expect(await payOne(p.id)).toBe('already_paid')
    expect(transfersTo(a.acct)).toHaveLength(1)
  })

  it('a transfer that went out unrecorded is found, not sent twice', async () => {
    const b = await readyWalker('Bo')
    await doneWalk(b.w, home, { day: '2026-03-03', payCents: 1500 })
    await buildPayouts(P)
    await approve(P)
    const [p] = await payoutsOf(b.w)
    // As if the last run made the transfer and then crashed before its commit.
    await stripe.createTransfer({ amountCents: 1500, destination: b.acct, idempotencyKey: 'crash', transferGroup: `payout_${p.id}`, description: '', metadata: {} })
    expect(await payOne(p.id)).toBe('already_paid')
    expect(transfersTo(b.acct)).toHaveLength(1)
    expect((await payoutsOf(b.w))[0]).toMatchObject({ status: 'paid' })
  })

  it('holds a payout until onboarding is done, then sends it', async () => {
    const w = await approvedWalker('Hal')
    await doneWalk(w, home, { day: '2026-03-06', payCents: 2000 })
    await buildPayouts(P)
    await approve(P)
    const [p] = await payoutsOf(w)
    expect(await payOne(p.id)).toBe('held')
    expect((await payoutsOf(w))[0].status).toBe('held')
    const { id } = await stripe.createConnectAccount({ walkerId: w, email: null })
    const ev = stripe.completeOnboarding(id)
    await sql(`update public.walker_profiles set stripe_connect_id = $2 where user_id = $1`, [w, id])
    const { body, header } = stripe.signed(ev)
    await webhook(new Request('http://x/api/stripe/webhook', { method: 'POST', body, headers: { 'stripe-signature': header } }))
    await runPayouts(mondayTen('2026-03-10'), await getConfig())
    expect((await payoutsOf(w))[0]).toMatchObject({ status: 'paid' })
    expect(transfersTo(id)).toEqual([expect.objectContaining({ amount: 2000 })])
  })

  it('a walker deactivated since the week is still paid', async () => {
    const d = await readyWalker('Dee')
    await doneWalk(d.w, home, { day: '2026-03-07', payCents: 1234 })
    await sql(`update public.profiles set status = 'deactivated', deactivated_at = now(), deactivation_reason = 'three strikes' where id = $1`, [d.w])
    await buildPayouts(P)
    await approve(P)
    expect(await payOne((await payoutsOf(d.w))[0].id)).toBe('paid')
    expect(transfersTo(d.acct)).toEqual([expect.objectContaining({ amount: 1234 })])
  })

  it('a week below zero is carried into the next one, never sent', async () => {
    const c = await readyWalker('Cal')
    await doneWalk(c.w, home, { day: '2026-03-03', payCents: 1000 })
    await deduction(c.w, '2026-03-04', 2500, 'no_show')
    await buildPayouts(P)
    expect((await payoutsOf(c.w))[0]).toMatchObject({ status: 'carried', net_cents: 0, carry_out_cents: -1500 })
    await doneWalk(c.w, home, { day: '2026-03-10', payCents: 4000 })
    await buildPayouts('2026-03-09')
    expect((await payoutsOf(c.w))[1]).toMatchObject({ status: 'pending', gross_cents: 4000, carry_in_cents: -1500, net_cents: 2500, carry_out_cents: 0 })
  })

  it('a refused transfer retries the next day and alerts the admin after the second failure', async () => {
    const f = await readyWalker('Fay')
    await doneWalk(f.w, home, { day: '2026-03-05', payCents: 1800 })
    await buildPayouts(P)
    await approve(P)
    stripe.failTransfersTo.add(f.acct)
    const [p] = await payoutsOf(f.w)
    clearDevOutbox()
    const t0 = mondayTen('2026-03-10')

    expect(await payOne(p.id, t0)).toBe('failed')
    let row = (await payoutsOf(f.w))[0]
    expect(row).toMatchObject({ status: 'failed', attempts: 1 })
    expect(new Date(row.next_retry_at).getTime()).toBe(t0.getTime() + 24 * 3_600_000)
    expect((await sql(`select count(*)::int n from public.admin_alerts where rule = 'payout_failed'`)).rows[0].n).toBe(0)

    // Not due again until the next day.
    await runPayouts(new Date(t0.getTime() + 3_600_000), await getConfig())
    expect((await payoutsOf(f.w))[0].attempts).toBe(1)

    const t1 = new Date(t0.getTime() + 25 * 3_600_000)
    await runPayouts(t1, await getConfig())
    row = (await payoutsOf(f.w))[0]
    expect(row).toMatchObject({ status: 'failed', attempts: 2 })
    const alerts = (await sql(`select title, entity_id, emailed_at from public.admin_alerts where rule = 'payout_failed'`)).rows
    expect(alerts).toEqual([expect.objectContaining({ entity_id: p.id })])
    expect(alerts[0].emailed_at).not.toBeNull()
    expect(devOutbox().filter((m) => m.to === 'admin@example.test' && m.subject.includes('payout'))).toHaveLength(1)

    // Fixed in Stripe: the admin retries now and it goes through, once.
    stripe.failTransfersTo.delete(f.acct)
    expect(await rpc(admin, 'admin_retry_payout', [p.id])).toMatchObject({ ok: true })
    // The retry is due from the database clock, so this run uses it too.
    await runPayouts(new Date(), await getConfig())
    expect((await payoutsOf(f.w))[0]).toMatchObject({ status: 'paid', attempts: 3 })
    expect(transfersTo(f.acct)).toHaveLength(1)
    expect((await sql(`select count(*)::int n from public.admin_alerts where rule = 'payout_failed'`)).rows[0].n).toBe(1)
  })

  it('an admin can mark a payout paid another way, with a reason, and it is audited', async () => {
    const m = await readyWalker('Max')
    await doneWalk(m.w, home, { day: '2026-03-05', payCents: 900 })
    await buildPayouts(P)
    const [p] = await payoutsOf(m.w)
    expect(await rpc(admin, 'admin_mark_payout_paid', [p.id, ''])).toMatchObject({ ok: false, code: 'REASON_REQUIRED' })
    expect(await rpc(admin, 'admin_mark_payout_paid', [p.id, 'Paid by check 1042'])).toMatchObject({ ok: true })
    expect((await payoutsOf(m.w))[0].status).toBe('paid')
    expect((await sql(`select reason from public.audit_log where action = 'payout_mark_paid' and entity_id = $1`, [p.id])).rows[0].reason).toBe('Paid by check 1042')
    expect(await payOne(p.id)).toBe('already_paid')
    expect(transfersTo(m.acct)).toHaveLength(0)
  })
})

describe('statements (WP-6.3)', () => {
  it("the statement and its CSV add up to the payout, and only the walker's own", async () => {
    const s = await readyWalker('Sol')
    await doneWalk(s.w, home, { day: '2026-03-16', payCents: 1167 })
    await doneWalk(s.w, home, { day: '2026-03-18', payCents: 2167, service: 'walk60', durationMin: 60 })
    await deduction(s.w, '2026-03-19', 350)
    await buildPayouts('2026-03-16')
    const [p] = await payoutsOf(s.w)
    const st = (await loadStatement(s.w, p.id))!
    expect(st.netCents).toBe(1167 + 2167 - 350)
    expect(st.lines.reduce((t, l) => t + l.amountCents, 0)).toBe(st.netCents)
    const csv = statementCsv(st).trim().split('\r\n')
    expect(csv[0]).toBe('Date,Type,Service,Amount (USD)')
    const amounts = csv.slice(1, -1).map((r) => Math.round(Number(r.split(',').at(-1)) * 100))
    expect(amounts.reduce((t, x) => t + x, 0)).toBe(p.net_cents)
    expect(csv.at(-1)).toContain(`,${(p.net_cents / 100).toFixed(2)}`)
    expect((await listMyPayouts(s.w)).map((x) => x.id)).toEqual([p.id])

    // The download route serves the same thing to the walker and nobody else.
    signInAs(s.w)
    const res = await statementRoute(new Request('http://x'), { params: Promise.resolve({ id: p.id }) })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(statementCsv(st))
    const other = await approvedWalker('Nosy')
    signInAs(other)
    expect((await statementRoute(new Request('http://x'), { params: Promise.resolve({ id: p.id }) })).status).toBe(404)
    expect(await loadStatement(other, p.id)).toBeNull()
  })

  it('a carried shortfall shows as its own line so the statement still adds up', async () => {
    const c = await readyWalker('Cora')
    await doneWalk(c.w, home, { day: '2026-03-23', payCents: 500 })
    await deduction(c.w, '2026-03-24', 1200, 'no_show')
    await buildPayouts('2026-03-23')
    await doneWalk(c.w, home, { day: '2026-03-31', payCents: 3000 })
    await buildPayouts('2026-03-30')
    for (const p of await payoutsOf(c.w)) {
      const st = (await loadStatement(c.w, p.id))!
      expect(st.lines.reduce((t, l) => t + l.amountCents, 0)).toBe(st.netCents)
    }
    expect((await payoutsOf(c.w)).map((p) => p.net_cents)).toEqual([0, 2300])
  })
})
