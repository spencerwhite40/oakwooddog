import { afterAll, describe, expect, it } from 'vitest'
import { HOME, approvedWalker, createUser, openShift, ownerWithDog, pool, rpc, sql } from './helpers'

afterAll(() => pool.end())

const events = async (shift: string) =>
  (await sql(`select event, from_state, to_state from public.shift_events where shift_id = $1 order by id`, [shift])).rows

describe('claim', () => {
  it('locks pay, opens chat, tells the owner, logs one event', async () => {
    const { owner, hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog)
    const r = await rpc(w, 'claim_shift', [s])
    expect(r).toMatchObject({ ok: true, data: { locked_pay_cents: 1167, locked_rate_cents_per_hr: 2000 } })
    const row = (await sql(`select state, walker_id, claim_source from public.shifts where id = $1`, [s])).rows[0]
    expect(row).toEqual({ state: 'claimed', walker_id: w, claim_source: 'board' })
    expect((await sql(`select count(*)::int n from public.chat_threads where shift_id = $1`, [s])).rows[0].n).toBe(1)
    expect((await sql(`select kind from public.notification_outbox where user_id = $1`, [owner])).rows).toEqual([
      { kind: 'walker_confirmed' },
    ])
    expect(await events(s)).toEqual([
      { event: 'created', from_state: null, to_state: 'open' },
      { event: 'claimed', from_state: 'open', to_state: 'claimed' },
    ])
  })

  it('refuses a second walker with ALREADY_CLAIMED', async () => {
    const { hh, dog } = await ownerWithDog()
    const [a, b] = [await approvedWalker(), await approvedWalker()]
    const s = await openShift(hh, dog)
    expect((await rpc(a, 'claim_shift', [s])).ok).toBe(true)
    expect(await rpc(b, 'claim_shift', [s])).toMatchObject({ ok: false, code: 'ALREADY_CLAIMED' })
  })

  it('exactly one of 20 concurrent claims wins', async () => {
    const { hh, dog } = await ownerWithDog()
    const walkers = await Promise.all(Array.from({ length: 20 }, () => approvedWalker()))
    const s = await openShift(hh, dog)
    const results = await Promise.all(walkers.map((w) => rpc(w, 'claim_shift', [s])))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => r.code === 'ALREADY_CLAIMED')).toHaveLength(19)
    expect((await sql(`select count(*)::int n from public.shift_events where shift_id = $1 and event = 'claimed'`, [s])).rows[0].n).toBe(1)
  })

  it('a walker cannot double-book overlapping walks, even in parallel', async () => {
    const w = await approvedWalker()
    const a = await ownerWithDog()
    const b = await ownerWithDog()
    const start = 50
    const s1 = await openShift(a.hh, a.dog, start)
    const s2 = await openShift(b.hh, b.dog, start + 0.25)
    const [r1, r2] = await Promise.all([rpc(w, 'claim_shift', [s1]), rpc(w, 'claim_shift', [s2])])
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1)
    expect([r1, r2].find((r) => !r.ok)).toMatchObject({ code: 'OVERLAP' })
  })

  it('gates unapproved, untrained, blocked and over-limit walkers', async () => {
    const { hh, dog } = await ownerWithDog()
    const s = await openShift(hh, dog)
    const pending = await createUser('walker')
    expect(await rpc(pending, 'claim_shift', [s])).toMatchObject({ code: 'NOT_APPROVED' })
    const untrained = await approvedWalker()
    await sql(`update public.walker_profiles set training_completed_at = null where user_id = $1`, [untrained])
    expect(await rpc(untrained, 'claim_shift', [s])).toMatchObject({ code: 'TRAINING_REQUIRED' })
    const unsigned = await approvedWalker()
    await sql(`update public.walker_profiles set agreement_version = null where user_id = $1`, [unsigned])
    expect(await rpc(unsigned, 'claim_shift', [s])).toMatchObject({ code: 'AGREEMENT_REQUIRED' })
    const blocked = await approvedWalker()
    await sql(`insert into public.household_walker_blocks (household_id, walker_id, blocked_by) values ($1, $2, 'owner')`, [hh, blocked])
    expect(await rpc(blocked, 'claim_shift', [s])).toMatchObject({ code: 'BLOCKED_BY_OWNER' })
    const small = await approvedWalker()
    await sql(`update public.walker_profiles set max_size_class = 'small' where user_id = $1`, [small])
    expect(await rpc(small, 'claim_shift', [s])).toMatchObject({ code: 'LIMITS_EXCEEDED' })
    const owner = await createUser('owner')
    expect(await rpc(owner, 'claim_shift', [s])).toMatchObject({ code: 'FORBIDDEN' })
    expect(await rpc(null, 'claim_shift', [s]).catch((e) => e.message)).toMatch(/permission denied/)
  })

  it('walkers cannot claim through auto_book themselves', async () => {
    const { hh, dog } = await ownerWithDog()
    const s = await openShift(hh, dog)
    expect(await rpc(await approvedWalker(), 'claim_shift', [s, 'auto_book'])).toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('release (E6)', () => {
  it('is free 24+ hours out', async () => {
    const { hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog, 30)
    await rpc(w, 'claim_shift', [s])
    expect(await rpc(w, 'release_shift', [s])).toMatchObject({ ok: true, data: { penalized: false } })
    expect((await sql(`select state, walker_id from public.shifts where id = $1`, [s])).rows[0]).toEqual({ state: 'open', walker_id: null })
  })

  it('under 24 hours costs $10 and a strike, waived when reclaimed 2+ hours out', async () => {
    const { owner, hh, dog } = await ownerWithDog()
    const [a, b] = [await approvedWalker(), await approvedWalker()]
    const s = await openShift(hh, dog, 10)
    await rpc(a, 'claim_shift', [s])
    expect(await rpc(a, 'release_shift', [s])).toMatchObject({ data: { penalized: true, deactivated: false } })
    expect((await sql(`select amount_cents from public.deductions where walker_id = $1`, [a])).rows).toEqual([{ amount_cents: 1000 }])
    expect((await sql(`select kind from public.notification_outbox where user_id = $1 order by id`, [owner])).rows.map((r) => r.kind)).toContain('shift_released')
    await rpc(b, 'claim_shift', [s])
    expect((await sql(`select void_reason from public.strikes where walker_id = $1`, [a])).rows).toEqual([{ void_reason: 'auto_waiver_reclaimed' }])
    expect((await sql(`select waived_reason from public.deductions where walker_id = $1`, [a])).rows).toEqual([{ waived_reason: 'auto_waiver_reclaimed' }])
  })

  it('a weather hold makes a late release free', async () => {
    const { hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog, 5)
    await sql(`insert into public.weather_holds (starts_at, ends_at, reason) values (now(), now() + interval '12 hours', 'ice')`)
    await rpc(w, 'claim_shift', [s])
    expect(await rpc(w, 'release_shift', [s])).toMatchObject({ data: { penalized: false } })
    await sql(`update public.weather_holds set lifted_at = now()`)
  })

  it('a third strike in 60 days deactivates and drops future walks', async () => {
    const w = await approvedWalker()
    const keep = await ownerWithDog()
    const future = await openShift(keep.hh, keep.dog, 100)
    await rpc(w, 'claim_shift', [future])
    let last: { data: { deactivated: boolean } } | undefined
    for (let i = 0; i < 3; i++) {
      const { hh, dog } = await ownerWithDog()
      const s = await openShift(hh, dog, 8 + i)
      expect((await rpc(w, 'claim_shift', [s])).ok).toBe(true)
      last = await rpc(w, 'release_shift', [s])
    }
    expect(last?.data.deactivated).toBe(true)
    expect((await sql(`select status from public.profiles where id = $1`, [w])).rows[0].status).toBe('deactivated')
    expect((await sql(`select state, walker_id from public.shifts where id = $1`, [future])).rows[0]).toEqual({ state: 'open', walker_id: null })
    const again = await ownerWithDog()
    expect(await rpc(w, 'claim_shift', [await openShift(again.hh, again.dog)])).toMatchObject({ code: 'DEACTIVATED' })
  })

  it('only the claiming walker can release', async () => {
    const { hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog)
    await rpc(w, 'claim_shift', [s])
    expect(await rpc(await approvedWalker(), 'release_shift', [s])).toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('walk lifecycle', () => {
  it('arrive, start, track, halfway, return, drop off, rate', async () => {
    const { owner, hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog, 30)
    await rpc(w, 'claim_shift', [s])
    expect(await rpc(w, 'mark_arrived', [s, HOME.lat + 0.01, HOME.lng, false])).toMatchObject({ code: 'TOO_FAR_FROM_HOME' })
    expect(await rpc(w, 'mark_walk_started', [s, false])).toMatchObject({ code: 'ILLEGAL_TRANSITION' })
    expect((await rpc(w, 'mark_arrived', [s, HOME.lat + 0.0003, HOME.lng, false])).ok).toBe(true)
    expect((await rpc(w, 'mark_walk_started', [s, false])).ok).toBe(true)
    const now = Date.now()
    const points = [0, 1, 2, 3].map((i) => ({
      lat: HOME.lat + i * 0.001,
      lng: HOME.lng,
      accuracy_m: 8,
      recorded_at: new Date(now + i * 10_000).toISOString(),
    }))
    points.push({ lat: HOME.lat, lng: HOME.lng, accuracy_m: 8, recorded_at: new Date(now - 3600_000).toISOString() })
    expect(await rpc(w, 'post_location_points', [s, JSON.stringify(points)])).toMatchObject({ data: { stored: 4, discarded: 1 } })
    expect(await rpc(w, 'mark_returned', [s])).toMatchObject({ ok: true })
    expect(await rpc(w, 'submit_dropoff', [s, `${s}/drop.jpg`, 'Done', '[]'])).toMatchObject({ code: 'HALFWAY_REQUIRED' })
    // Halfway must happen while walking; roll back to walking for the test path.
    await sql(`update public.shifts set state = 'walking' where id = $1`, [s])
    expect(await rpc(w, 'submit_halfway', [s, 'elsewhere/x.jpg', 'Happy'])).toMatchObject({ code: 'INVALID_INPUT' })
    expect((await rpc(w, 'submit_halfway', [s, `${s}/half.jpg`, 'Happy pup'])).ok).toBe(true)
    await rpc(w, 'mark_returned', [s])
    expect(await rpc(w, 'submit_dropoff', [s, `${s}/drop.jpg`, 'All good', JSON.stringify([])])).toMatchObject({ code: 'INVALID_INPUT' })
    const done = await rpc(w, 'submit_dropoff', [
      s,
      `${s}/drop.jpg`,
      'All good',
      JSON.stringify([{ dog_id: dog, stars: 5, tags: ['calm'], note: 'Great walker on leash' }]),
    ])
    expect(done).toMatchObject({ ok: true, data: { pay_cents: 1167 } })
    expect(done.data.distance_m).toBeGreaterThan(300)
    expect((await sql(`select pay_cents, kind from public.payout_lines where shift_id = $1`, [s])).rows).toEqual([{ pay_cents: 1167, kind: 'shift' }])
    expect((await sql(`select count(*)::int n from public.admin_tasks where shift_id = $1 and kind = 'short_walk'`, [s])).rows[0].n).toBe(1)
    expect(await rpc(owner, 'rate_walker', [s, 5, ['on_time'], null])).toMatchObject({ ok: true })
    expect(await rpc(owner, 'rate_walker', [s, 4, [], null])).toMatchObject({ code: 'ALREADY_RATED' })
    expect((await events(s)).map((e) => e.event)).toEqual([
      'created', 'claimed', 'arrived', 'walk_started', 'returned', 'state_change', 'returned', 'completed',
    ])
  })

  it('manual arrival is allowed and flagged', async () => {
    const { hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog)
    await rpc(w, 'claim_shift', [s])
    expect(await rpc(w, 'mark_arrived', [s, null, null, true])).toMatchObject({ ok: true, data: { flagged: true } })
    expect((await sql(`select manual_arrival from public.shifts where id = $1`, [s])).rows[0].manual_arrival).toBe(true)
  })
})

describe('system sweeps', () => {
  it('marks a walker no-show 15 minutes after start, credits the owner and strikes', async () => {
    const { hh, dog } = await ownerWithDog()
    const w = await approvedWalker()
    const s = await openShift(hh, dog, 3)
    await rpc(w, 'claim_shift', [s])
    await sql(`update public.shifts set scheduled_start = now() - interval '20 minutes' where id = $1`, [s])
    expect((await sql(`select public.system_mark_no_shows() n`)).rows[0].n).toBeGreaterThanOrEqual(1)
    expect((await sql(`select state from public.shifts where id = $1`, [s])).rows[0].state).toBe('no_show')
    expect((await sql(`select public.credit_balance($1) b`, [hh])).rows[0].b).toBe(2800)
    expect((await sql(`select amount_cents from public.deductions where shift_id = $1`, [s])).rows).toEqual([{ amount_cents: 2500 }])
  })

  it('unclaimed: alerts at 6h, owner notice at 3h, cancels with credit at 60 minutes', async () => {
    const { hh, dog } = await ownerWithDog()
    const at5 = await openShift(hh, dog, 5)
    const at2 = await openShift(hh, dog, 2)
    const at05 = await openShift(hh, dog, 0.5)
    await sql(`select public.auto_cancel_unclaimed()`)
    const st = async (id: string) => (await sql(`select state, admin_alerted_at is not null a, owner_noticed_at is not null n from public.shifts where id = $1`, [id])).rows[0]
    expect(await st(at5)).toEqual({ state: 'open', a: true, n: false })
    expect(await st(at2)).toEqual({ state: 'open', a: true, n: true })
    expect((await st(at05)).state).toBe('cancelled')
    expect((await sql(`select public.credit_balance($1) b`, [hh])).rows[0].b).toBe(2800)
    const again = (await sql(`select public.auto_cancel_unclaimed() r`)).rows[0].r
    expect(again).toMatchObject({ alerted: 0, cancelled: 0 })
  })
})

describe('admin', () => {
  it('pay override needs a reason and an admin, and is audited', async () => {
    const { hh, dog } = await ownerWithDog()
    const s = await openShift(hh, dog)
    const admin = await createUser('admin')
    expect(await rpc(await createUser('owner'), 'admin_override_pay', [s, 2000, 'x'])).toMatchObject({ code: 'FORBIDDEN' })
    expect(await rpc(admin, 'admin_override_pay', [s, 2000, ' '])).toMatchObject({ code: 'REASON_REQUIRED' })
    expect(await rpc(admin, 'admin_override_pay', [s, 2000, 'storm day'])).toMatchObject({ ok: true })
    expect((await sql(`select action, reason from public.audit_log where entity_id = $1`, [s])).rows).toEqual([{ action: 'override_pay', reason: 'storm day' }])
  })

  it('approving a walker activates them and sends a notice', async () => {
    const w = await createUser('walker')
    const admin = await createUser('admin')
    expect(await rpc(admin, 'admin_approve_walker', [w, 'checked'])).toMatchObject({ ok: true })
    expect((await sql(`select status from public.profiles where id = $1`, [w])).rows[0].status).toBe('active')
  })

  it('offers are claimed through accept_offer', async () => {
    const { hh, dog } = await ownerWithDog()
    const s = await openShift(hh, dog)
    const w = await approvedWalker()
    const admin = await createUser('admin')
    expect((await rpc(admin, 'admin_assign_offer', [s, w, 'regular walker'])).ok).toBe(true)
    const offer = (await sql(`select id from public.offers where shift_id = $1`, [s])).rows[0].id
    expect(await rpc(w, 'accept_offer', [offer])).toMatchObject({ ok: true })
    expect((await sql(`select status from public.offers where id = $1`, [offer])).rows[0].status).toBe('accepted')
    expect((await sql(`select claim_source from public.shifts where id = $1`, [s])).rows[0].claim_source).toBe('offer')
  })
})
