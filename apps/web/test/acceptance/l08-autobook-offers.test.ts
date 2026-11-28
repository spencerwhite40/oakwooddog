import { describe, expect, it } from 'vitest'
import { at, dayFromToday, newAdmin, newWalker, one, q, readyOwner, shiftAt, signIn } from './fixtures'

// L8 Auto-book and offers: an auto-book walker gets a matching walk through the claim path; admin sends an
// offer that leaves the walk open until the walker accepts; admin has no way to force-assign a walk.

const { runAutoBookJob } = await import('@/lib/walkerJobs')
const { sendOffer } = await import('@/server/adminScheduleActions')
const { acceptOffer } = await import('@/server/walkerOfferActions')
const { withUser } = await import('@/lib/db')

describe('L8 auto-book and offers', () => {
  it('auto-books a matching walk, sends an offer, and cannot force-assign', async () => {
    const owner = await readyOwner()
    const admin = await newAdmin()
    const auto = await newWalker({ first: 'Auto' })
    await q(`insert into public.auto_book_rules (walker_id, enabled, min_rate_cents_per_hr, max_shifts_per_day) values ($1, true, 2000, 2)`, [auto])
    const picky = await newWalker({ first: 'Picky' })
    await q(`insert into public.auto_book_rules (walker_id, enabled, min_rate_cents_per_hr, max_shifts_per_day) values ($1, true, 2900, 2)`, [picky])
    const offered = await newWalker({ first: 'Offered' })

    // Auto-book: the walk goes to the walker whose rules it matches, through the claim path.
    const day = dayFromToday(4)
    const matching = await shiftAt(owner.household, owner.dogs, at(day, '10:00'))
    const r = await runAutoBookJob()
    expect('skipped' in r).toBe(false)
    expect(await one(`select state, walker_id, claim_source from public.shifts where id = $1`, [matching])).toEqual({ state: 'claimed', walker_id: auto, claim_source: 'auto_book' })
    expect((await one(`select count(*)::int n from public.shift_events where shift_id = $1 and to_state = 'claimed'`, [matching])).n).toBe(1)
    expect((await one(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'auto_booked' and data ->> 'shift_id' = $2`, [auto, matching])).n).toBe(1)
    // Running again does not book it twice.
    await runAutoBookJob()
    expect((await one(`select walker_id from public.shifts where id = $1`, [matching])).walker_id).toBe(auto)

    // An offer: the walk stays open until the walker says yes. Auto-book is off for this walk's hour.
    await q(`update public.auto_book_rules set enabled = false`)
    const walk = await shiftAt(owner.household, owner.dogs, at(day, '15:00'))
    signIn(admin)
    const offer = await sendOffer({ shiftId: walk, walkerId: offered, reason: 'Knows the dog', expiresMinutes: 60 })
    expect(offer.ok).toBe(true)
    if (!offer.ok) return
    expect(await one(`select state, walker_id from public.shifts where id = $1`, [walk])).toEqual({ state: 'open', walker_id: null })
    expect((await one(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'shift_offer' and data ->> 'shift_id' = $2`, [offered, walk])).n).toBe(1)

    // Admin cannot force-assign: no assign function exists, a direct write changes nothing, and an offer
    // on a walk someone holds is refused.
    // The only "assign" functions: support tickets, and an old name that only sends an offer.
    expect((await q(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname ~* 'assign|force' order by 1`)).map((r) => r.proname)).toEqual([
      'admin_assign_offer',
      'admin_support_assign',
    ])
    const other = await newWalker({ first: 'Other' })
    expect(await withUser(admin, async (c) => (await c.query(`select public.admin_assign_offer($1, $2, 'try') r`, [walk, other])).rows[0].r)).toMatchObject({ ok: true })
    expect(await one(`select state, walker_id from public.shifts where id = $1`, [walk])).toEqual({ state: 'open', walker_id: null })
    await withUser(admin, (c) => c.query(`update public.shifts set walker_id = $2, state = 'claimed' where id = $1`, [walk, offered])).catch(() => null)
    expect(await one(`select state, walker_id from public.shifts where id = $1`, [walk])).toEqual({ state: 'open', walker_id: null })
    expect(await withUser(admin, async (c) => (await c.query(`select public.admin_send_offer($1, $2, 'reassign', 60) r`, [matching, offered])).rows[0].r)).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    })
    expect((await one(`select walker_id from public.shifts where id = $1`, [matching])).walker_id).toBe(auto)

    signIn(offered)
    expect(await acceptOffer(offer.data!.offerId)).toEqual({ ok: true })
    expect(await one(`select state, walker_id, claim_source from public.shifts where id = $1`, [walk])).toEqual({ state: 'claimed', walker_id: offered, claim_source: 'offer' })
  })
})
