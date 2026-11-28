import { beforeAll, describe, expect, it } from 'vitest'
import { deduction, doneWalk, fd, jar, redirectOf, signInAs } from './phase6.fixtures'
import { approvedWalker, as, createUser, ownerWithDog, refused, rpc, sql } from '../../../packages/db/test/helpers'

// WP-6.4 metrics, 6.5 scorecard, 6.6 margin, 6.7 alerts, 6.8 year-end 1099 figures and 6.9 retention.

const { addLocalDays, localDate, weekStartMonday, zonedToUtc } = await import('@opc/core')
const { getConfig } = await import('@/lib/config')
const { resetEnv } = await import('@/lib/env')
const { fakeStripe } = await import('@/lib/stripe')
const { devOutbox, clearDevOutbox } = await import('@/lib/mail')
const { loadMyMetrics, fillWalkerStats, loadScorecard, loadScorecards } = await import('@/lib/walkerMetrics')
const { evaluateRules, runAlerts } = await import('@/lib/alerts')
const { runRetention } = await import('@/lib/retention')
const { withService } = await import('@/lib/db')
const { loadMargin, marginCsv } = await import('@/server/adminReportsData')
const { buildPayouts, payOne } = await import('@/lib/payouts')
const { yearEndRows, yearEndCsv, payoutsCsv, loadPayoutsScreen } = await import('@/server/adminPayoutsData')
const { GET: yearEndRoute } = await import('@/app/admin/(console)/payouts/year-end/route')
const { GET: statsCron } = await import('@/app/api/cron/stats/route')
const { GET: exportRoute } = await import('@/app/admin/(console)/payouts/export/route')
const payoutActions = await import('@/server/adminPayouts')

const cfg = await getConfig()
const tz = cfg.timezone
const today = localDate(new Date(), tz)
let home: Awaited<ReturnType<typeof ownerWithDog>>
let admin: string

beforeAll(async () => {
  home = await ownerWithDog('Rita')
  admin = await createUser('admin', 'Ada')
})

describe('walker metrics (WP-6.4)', () => {
  it('adds up the seeded walks for each range, with miles from the walk summaries', async () => {
    const w = await approvedWalker('Mona')
    const d1 = addLocalDays(today, -3)
    const d2 = addLocalDays(today, -2)
    const d3 = addLocalDays(today, -1)
    await doneWalk(w, home, { day: d1, distanceM: 3219, durationS: 1800, payCents: 1167, stars: 5, tags: ['gentle'] })
    await doneWalk(w, home, { day: d2, service: 'walk60', durationMin: 60, distanceM: 1609, durationS: 3600, payCents: 2000, stars: 4, tags: ['gentle', 'on time'], lateMin: 10 })
    await doneWalk(w, home, { day: d3, distanceM: null, payCents: 1167, manualArrival: true })
    await deduction(w, d2, 300)

    const all = (await loadMyMetrics(w, 'all', cfg))!
    expect(all.volume).toMatchObject({ walks: 3, dog_visits: 3, dogs_cared_for: 1, miles: 3, hours: 1.5 })
    expect(all.reliability).toMatchObject({ arrivals: 3, on_time: 2, on_time_pct: 66.7, no_shows: 0 })
    expect(all.quality).toMatchObject({ ratings: 2, avg_rating: 4.5, top_tags: ['gentle', 'on time'] })
    expect(all.quality.distribution).toMatchObject({ '4': 1, '5': 1 })
    expect(all.integrity).toMatchObject({ gps_complete: 2, manual_arrivals: 1, short_walks: 0 })
    expect(all.earnings).toMatchObject({ earned_cents: 4334, deduction_cents: 300, net_cents: 4034 })

    const days = [d1, d2, d3]
    const week = (await loadMyMetrics(w, 'week', cfg))!
    expect(week.volume.walks).toBe(days.filter((d) => d >= weekStartMonday(today)).length)
    const month = (await loadMyMetrics(w, 'month', cfg))!
    expect(month.volume.walks).toBe(days.filter((d) => d >= `${today.slice(0, 7)}-01`).length)

    // Private to the walker: another walker is refused.
    const other = await approvedWalker('Nosy')
    const r = await rpc(other, 'walker_metrics', [w, '2020-01-01', today])
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('fills walker_stats_daily for yesterday from the nightly job', async () => {
    const w = await approvedWalker('Stella')
    const y = addLocalDays(today, -1)
    await doneWalk(w, home, { day: y, distanceM: 1609, durationS: 1800, payCents: 1250, stars: 5 })
    process.env.CRON_SECRET = 'test-cron-secret'
    resetEnv()
    try {
      expect((await statsCron(new Request('http://x/api/cron/stats', { headers: { authorization: 'Bearer nope' } }))).status).toBe(401)
      const res = await statsCron(new Request('http://x/api/cron/stats', { headers: { authorization: 'Bearer test-cron-secret' } }))
      expect(res.status).toBe(200)
    } finally {
      delete process.env.CRON_SECRET
      resetEnv()
    }
    const row = (await sql(`select walks, dogs, miles::float as miles, minutes, earned_cents, avg_owner_rating::float as r from public.walker_stats_daily where walker_id = $1 and date = $2`, [w, y])).rows
    expect(row).toEqual([{ walks: 1, dogs: 1, miles: 1, minutes: 30, earned_cents: 1250, r: 5 }])
    // Running the same day again replaces, never doubles.
    await fillWalkerStats(new Date(), cfg)
    expect((await sql(`select count(*)::int n from public.walker_stats_daily where walker_id = $1`, [w])).rows[0].n).toBe(1)
  })
})

describe('walker scorecard (WP-6.5)', () => {
  it('flags the walker who trips each rule and leaves a steady walker clear', async () => {
    const bad = await approvedWalker('Flagg')
    const good = await approvedWalker('Aaron')
    for (const [i, stars] of [3, 3, 4].entries()) {
      await doneWalk(bad, home, { day: addLocalDays(today, -5 + i), stars, manualArrival: i < 2, durationS: i === 0 ? 600 : 1800, gpsGaps: i === 1 ? 2 : 0 })
      await doneWalk(good, home, { day: addLocalDays(today, -5 + i), stars: 5 })
    }
    const s1 = (await sql(`select id from public.shifts where walker_id = $1 limit 1`, [bad])).rows[0].id
    await sql(`insert into public.shift_events (shift_id, event, actor_id, actor_role, created_at) values ($1, 'released', $2, 'walker', now() - interval '2 days'), ($1, 'released', $2, 'walker', now() - interval '3 days')`, [s1, bad])

    const card = (await loadScorecard(admin, bad, cfg))!
    expect(card.flags.map((f) => f.code).sort()).toEqual(['cancellations', 'gps_gaps', 'low_rating', 'manual_arrivals', 'short_walks'])
    expect(card.inputs).toMatchObject({ lastRatedAvg: 3.33, lastRatedCount: 3, cancellations14d: 2 })
    expect(card.last28?.volume.walks).toBe(3)
    expect((await loadScorecard(admin, good, cfg))!.flags).toEqual([])

    const list = await loadScorecards(admin, cfg)
    const order = list.map((r) => r.walkerId)
    expect(order.indexOf(bad)).toBeLessThan(order.indexOf(good))
    // Admins only.
    expect(await rpc(good, 'walker_scorecard_inputs', [bad])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})

describe('margin (WP-6.6)', () => {
  it('matches the hand calculation on seeded walks', async () => {
    const w = await approvedWalker('Marge')
    await doneWalk(w, home, { day: '2026-06-02', service: 'walk30', priceCents: 2800, payCents: 1167, walkerMinutes: 35, claimedHoursBefore: 80 })
    await doneWalk(w, home, { day: '2026-06-03', service: 'walk60', durationMin: 60, priceCents: 4500, payCents: 2000, walkerMinutes: 65, claimedHoursBefore: 1 })
    const m = await loadMargin(admin, { from: '2026-06-01', to: '2026-06-07' }, cfg)
    expect(m.total).toMatchObject({ shifts: 2, revenueCents: 7300, payCents: 3167, takeCents: 4133, takePerHourCents: 2480 })
    const by = Object.fromEntries(m.byService.map((g) => [g.key, g]))
    expect(by.walk30).toMatchObject({ takeCents: 1633, takePerHourCents: 2799 })
    expect(by.walk60).toMatchObject({ takeCents: 2500, takePerHourCents: 2308 })
    expect(m.byBucket.find((b) => b.key.startsWith('under'))?.shifts).toBe(1)
    expect(m.byWeek).toEqual([expect.objectContaining({ weekStart: '2026-06-01', shifts: 2, takeCents: 4133 })])
    const csv = marginCsv(m, tz).trim().split('\r\n')
    expect(csv).toHaveLength(1 + 2 + 1)
    expect(csv.at(-1)).toContain('73.00')
    expect(csv.at(-1)).toContain('41.33')
    await refused(as(w, (c) => c.query(`select * from public.admin_margin_rows(now() - interval '1 year', now())`)))
  })
})

describe('alerts (WP-6.7)', () => {
  // A fixed moment well after every other walk in this file, so each rule sees only its crafted rows.
  const NOW = new Date('2027-03-10T15:00:00Z')
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
  async function shift(state: string, start: Date, extra: Record<string, unknown> = {}) {
    const w = (extra.walker as string | undefined) ?? null
    const id = (
      await sql(
        `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class,
           customer_price_cents, state, walker_id, claimed_at, locked_pay_cents, walk_started_at, take_floor_applied, completed_at)
         values ($1, (select id from public.services where code = 'walk30'), 'one_off', $2, 30, $3, $4, 1, 'medium', $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
        [
          home.hh,
          start,
          extra.minutes ?? 35,
          [home.dog],
          extra.price ?? 2800,
          state,
          w,
          extra.claimedAt ?? (w ? new Date(start.getTime() - 48 * 3_600_000) : null),
          extra.pay ?? (w ? 1167 : null),
          extra.walkStarted ?? null,
          extra.floor ?? false,
          state === 'complete' ? new Date(start.getTime() + 35 * 60_000) : null,
        ],
      )
    ).rows[0].id as string
    return id
  }

  it('fires each rule only on its crafted case, once, and emails the admin address', async () => {
    const w = await approvedWalker('Alert')
    const soon = await shift('open', at(120))
    await shift('open', at(600))
    const silent = await shift('walking', at(-30), { walker: w, walkStarted: at(-10) })
    const live = await shift('walking', at(-30), { walker: w, walkStarted: at(-10) })
    await sql(`insert into public.location_points (shift_id, lat, lng, recorded_at) values ($1, 39.7, -84.2, $2)`, [live, at(-1)])
    const failed = (await sql(`insert into public.orders (household_id, kind, amount_cents, card_cents, status, failure_count, last_failed_at, failure_message) values ($1, 'one_off', 2800, 2800, 'failed', 1, $2, 'Card declined') returning id`, [home.hh, at(-60)])).rows[0].id
    await sql(`insert into public.orders (household_id, kind, amount_cents, card_cents, status, failure_count, last_failed_at) values ($1, 'one_off', 2800, 2800, 'failed', 1, $2)`, [home.hh, at(-48 * 60)])
    const noShow = await shift('no_show', at(-180), { walker: w })
    await shift('no_show', at(-30 * 60), { walker: w })
    const floor = await shift('claimed', at(30 * 60), { walker: w, claimedAt: at(-120), floor: true })
    await shift('claimed', at(30 * 60), { walker: w, claimedAt: at(-40 * 60), floor: true })
    await shift('complete', at(-24 * 60), { walker: w, price: 1500, pay: 1400, minutes: 60, claimedAt: at(-72 * 60) })

    const found = await withService((c) => evaluateRules(c, NOW, cfg))
    const by = (rule: string) => found.filter((a) => a.rule === rule).map((a) => a.entityId)
    expect(by('open_soon')).toEqual([soon])
    expect(by('no_gps')).toEqual([silent])
    expect(by('payment_failed')).toEqual([failed])
    expect(by('no_show')).toEqual([noShow])
    expect(by('take_floor')).toEqual([floor])
    expect(by('payout_failed')).toEqual([])
    expect(by('low_take_7d')).toEqual(['2027-03-10'])
    expect(found.find((a) => a.rule === 'low_take_7d')!.data).toMatchObject({ takePerHourCents: 100, shifts: 1 })

    clearDevOutbox()
    const first = await runAlerts(NOW, cfg)
    expect(first).toMatchObject({ raised: 6, emailed: 6, failed: 0 })
    expect(devOutbox().filter((m) => m.to === 'admin@example.test')).toHaveLength(6)
    expect(await runAlerts(NOW, cfg)).toMatchObject({ raised: 0, emailed: 0 })
    expect((await sql(`select count(*)::int n from public.admin_alerts where resolved_at is null`)).rows[0].n).toBe(6)

    // Resolving is an admin step.
    const one = (await sql(`select id from public.admin_alerts limit 1`)).rows[0].id
    expect(await rpc(w, 'admin_resolve_alert', [one])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await rpc(admin, 'admin_resolve_alert', [one])).toMatchObject({ ok: true })
  })
})

describe('year-end 1099 figures (WP-6.8)', () => {
  it('totals equal the paid payouts, with tax form status and no tax numbers', async () => {
    const stripe = fakeStripe()
    const paid = await approvedWalker('Penny')
    const { id: acct } = await stripe.createConnectAccount({ walkerId: paid, email: null })
    stripe.completeOnboarding(acct)
    await sql(`update public.walker_profiles set stripe_connect_id = $2, payouts_enabled = true, stripe_details_submitted = true where user_id = $1`, [paid, acct])
    const held = await approvedWalker('Hector')
    for (const w of [paid, held]) {
      await doneWalk(w, home, { day: '2026-11-03', payCents: 1167 })
      await doneWalk(w, home, { day: '2026-11-05', payCents: 2000 })
    }
    await buildPayouts('2026-11-02')
    expect(await rpc(admin, 'admin_approve_payouts', ['2026-11-02'])).toMatchObject({ ok: true })
    for (const r of (await sql(`select id from public.payouts where period_start = '2026-11-02'`)).rows) await payOne(r.id)
    const statuses = Object.fromEntries((await sql(`select walker_id, status::text s from public.payouts where period_start = '2026-11-02'`)).rows.map((r) => [r.walker_id, r.s]))
    expect(statuses).toMatchObject({ [paid]: 'paid', [held]: 'held' })

    const year = Number(localDate(new Date(), tz).slice(0, 4))
    const rows = await yearEndRows(admin, year)
    const sum = (await sql(`select coalesce(sum(net_cents), 0)::int s from public.payouts where status = 'paid'`)).rows[0].s
    expect(rows.reduce((t, r) => t + r.paidCents, 0)).toBe(sum)
    expect(rows.find((r) => r.walkerId === paid)).toMatchObject({ payouts: 1, paidCents: 3167, taxFormStatus: 'Tax details on file with Stripe' })
    expect(rows.find((r) => r.walkerId === held)).toBeUndefined()

    const csv = await yearEndCsv(admin, year)
    const lines = csv.trim().split('\r\n')
    expect(lines[0]).toBe('Year,Walker,Paid payouts,Tax form status,Total paid (USD)')
    expect(lines.at(-2)).toBe(`${year},All walkers,${rows.reduce((t, r) => t + r.payouts, 0)},,${(sum / 100).toFixed(2)}`)
    expect(lines.at(-1)).toMatch(/Stripe produces and files the 1099 forms/)
    expect(csv).not.toMatch(/SSN|EIN|TIN|tax id/i)

    // The accounting export for the week adds up to the batch.
    const week = await payoutsCsv(admin, '2026-11-02')
    expect(week).toContain('31.67')
    const screen = await loadPayoutsScreen(admin, '2026-11-02', cfg)
    expect(screen.payouts.filter((p) => [paid, held].includes(p.walkerId)).map((p) => p.netCents)).toEqual([3167, 3167])

    // The download route is for active admins only.
    signInAs(paid)
    expect((await yearEndRoute(new Request(`http://x/admin/payouts/year-end?year=${year}`))).status).toBe(401)
    jar.clear()
    expect((await yearEndRoute(new Request(`http://x/admin/payouts/year-end?year=${year}`))).status).toBe(401)
    signInAs(admin)
    const res = await yearEndRoute(new Request(`http://x/admin/payouts/year-end?year=${year}`))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(csv)
  })
})

describe('retention (WP-6.9)', () => {
  it('deletes old route points, chat and access reveals, and keeps recent ones', async () => {
    const w = await approvedWalker('Ret')
    const now = new Date()
    const old = new Date(now.getTime() - 400 * 86_400_000)
    const veryOld = new Date(now.getTime() - 800 * 86_400_000)
    const recent = new Date(now.getTime() - 86_400_000)
    const a = await doneWalk(w, home, { day: localDate(old, tz) })
    const b = await doneWalk(w, home, { day: localDate(recent, tz) })
    await sql(`update public.walk_summaries set polyline = 'abc', created_at = $2 where shift_id = $1`, [a, old])
    await sql(`update public.walk_summaries set polyline = 'def' where shift_id = $1`, [b])
    await sql(`insert into public.location_points (shift_id, lat, lng, recorded_at) values ($1, 39.7, -84.2, $3), ($2, 39.7, -84.2, $4)`, [a, b, old, recent])
    const ta = (await sql(`insert into public.chat_threads (shift_id, owner_id, walker_id) values ($1, $2, $3) returning id`, [a, home.owner, w])).rows[0].id
    await sql(`insert into public.chat_messages (thread_id, sender_id, body, created_at) values ($1, $2, 'old hello', $3), ($1, $2, 'new hello', $4)`, [ta, w, old, recent])
    await sql(`insert into public.access_reveals (shift_id, walker_id, fields, revealed_at) values ($1, $2, '{lockbox}', $3), ($1, $2, '{lockbox}', $4)`, [a, w, veryOld, old])

    const counts = await runRetention(now)
    expect(counts).toMatchObject({ location_points: 1, polylines: 1, chat_messages: 1, access_reveals: 1 })
    expect((await sql(`select shift_id from public.location_points where shift_id in ($1, $2)`, [a, b])).rows).toEqual([{ shift_id: b }])
    expect((await sql(`select shift_id, polyline from public.walk_summaries where shift_id in ($1, $2) order by polyline nulls first`, [a, b])).rows).toEqual([
      { shift_id: a, polyline: null },
      { shift_id: b, polyline: 'def' },
    ])
    expect((await sql(`select body from public.chat_messages where thread_id = $1`, [ta])).rows).toEqual([{ body: 'new hello' }])
    expect((await sql(`select count(*)::int n from public.access_reveals where shift_id = $1`, [a])).rows[0].n).toBe(1)
    expect((await sql(`select counts from public.retention_runs order by id desc limit 1`)).rows[0].counts).toEqual(counts)
    // Kept records stay: the walks themselves are untouched.
    expect((await sql(`select count(*)::int n from public.shifts where id in ($1, $2)`, [a, b])).rows[0].n).toBe(2)
  })
})

describe('D-09 payout buttons', () => {
  it('approves the batch, pays who can be paid, retries a failure and marks one paid with a reason', async () => {
    const stripe = fakeStripe()
    const ready = async (first: string) => {
      const w = await approvedWalker(first)
      const { id } = await stripe.createConnectAccount({ walkerId: w, email: null })
      stripe.completeOnboarding(id)
      await sql(`update public.walker_profiles set stripe_connect_id = $2, payouts_enabled = true, stripe_details_submitted = true where user_id = $1`, [w, id])
      return { w, id }
    }
    const ok = await ready('Okay')
    const bad = await ready('Bounce')
    const none = await approvedWalker('Nobank')
    for (const w of [ok.w, bad.w, none]) await doneWalk(w, home, { day: '2026-11-17', payCents: 1500 })
    await buildPayouts('2026-11-16')
    stripe.failTransfersTo.add(bad.id)
    const P = '2026-11-16'
    const status = async (w: string) => (await sql(`select id, status::text s, manual_reason from public.payouts where walker_id = $1 and period_start = $2`, [w, P])).rows[0]

    signInAs(bad.w)
    await expect(payoutActions.approveBatchAction(fd({ period: P }))).rejects.toThrow()
    signInAs(admin)
    expect(await redirectOf(payoutActions.approveBatchAction(fd({ period: 'nope' })))).toBe('/admin/payouts?msg=bad')
    expect(await redirectOf(payoutActions.approveBatchAction(fd({ period: P })))).toBe(`/admin/payouts?period=${P}&msg=approved`)
    expect((await status(ok.w)).s).toBe('paid')
    expect((await status(bad.w)).s).toBe('failed')
    expect((await status(none)).s).toBe('held')
    expect(await redirectOf(payoutActions.approveBatchAction(fd({ period: P })))).toBe(`/admin/payouts?period=${P}&msg=nothing`)

    stripe.failTransfersTo.delete(bad.id)
    const badId = (await status(bad.w)).id
    expect(await redirectOf(payoutActions.retryPayoutAction(fd({ period: P, payoutId: badId })))).toBe(`/admin/payouts?period=${P}&msg=retried`)
    expect((await status(bad.w)).s).toBe('paid')

    const heldId = (await status(none)).id
    expect(await redirectOf(payoutActions.markPaidAction(fd({ period: P, payoutId: heldId, reason: 'no' })))).toBe(`/admin/payouts?period=${P}&msg=reason`)
    expect(await redirectOf(payoutActions.markPaidAction(fd({ period: P, payoutId: heldId, reason: 'Paid by check 1042' })))).toBe(`/admin/payouts?period=${P}&msg=marked`)
    expect(await status(none)).toMatchObject({ s: 'paid', manual_reason: 'Paid by check 1042' })
    expect((await sql(`select count(*)::int n from public.audit_log where entity_id = $1 and reason = 'Paid by check 1042'`, [heldId])).rows[0].n).toBe(1)

    const res = await exportRoute(new Request(`http://x/admin/payouts/export?period=${P}`))
    expect(res.status).toBe(200)
    const csv = await res.text()
    const lines = csv.trim().split('\r\n')
    for (const n of ['Okay', 'Bounce', 'Nobank']) expect(lines.filter((l) => l.includes(`,${n},paid,`))).toHaveLength(1)
    const total = (await sql(`select sum(net_cents)::int s from public.payouts where period_start = $1`, [P])).rows[0].s
    expect(lines.at(-1)).toMatch(new RegExp(`^${P},2026-11-22,All walkers,.*,${(total / 100).toFixed(2)}$`))
  })
})
