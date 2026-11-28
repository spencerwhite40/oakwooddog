import { beforeAll, describe, expect, it, vi } from 'vitest'
import { approvedWalker, as, ownerWithDog, openShift, refused, rpc, sql } from '../../../packages/db/test/helpers'

// WP-3.7 releases and strikes: a late release costs $10 and a strike unless another walker claims it at
// least 2 hours before the start; a no-show costs $25 and a strike; 3 strikes in 60 days deactivates the
// walker and returns their walks to the board.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.4.5.6' }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { releaseShiftAction } = await import('@/server/walkerActions')
const { releasePreview } = await import('@/lib/walkerShift')
const { loadStanding } = await import('@/lib/walker')
const { runNoShowJob } = await import('@/lib/walkerJobs')
const { getConfig } = await import('@/lib/config')

const signInAs = (uid: string) => {
  jar.clear()
  jar.set(DEV_COOKIE, signDev(uid))
}
const fd = (o: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) f.set(k, v)
  return f
}
const penalties = async (walker: string, shift: string) => ({
  strikes: (await sql(`select kind, voided_at, void_reason from public.strikes where walker_id = $1 and shift_id = $2`, [walker, shift])).rows,
  deductions: (await sql(`select amount_cents, reason, waived_at from public.deductions where walker_id = $1 and shift_id = $2`, [walker, shift])).rows,
})
/** A walk that is already this walker's. */
async function claimed(walker: string, hoursOut: number) {
  const s = await openShift(home.hh, home.dog, hoursOut)
  const r = await rpc(walker, 'claim_shift', [s, 'board'])
  if (!r.ok) throw new Error(`claim failed: ${r.code}`)
  return s
}

let home: Awaited<ReturnType<typeof ownerWithDog>>
beforeAll(async () => {
  home = await ownerWithDog('StrikeOwner')
})

describe('releasing a walk', () => {
  it('is free 30 hours out', async () => {
    const w = await approvedWalker('Early')
    const s = await claimed(w, 30)
    const cfg = await getConfig()
    expect((await releasePreview(w, s, cfg))?.penalized).toBe(false)
    signInAs(w)
    const r = await releaseShiftAction({}, fd({ shiftId: s, reason: 'schedule' }))
    expect(r.ok).toBe(true)
    expect(r.penalized).toBe(false)
    const p = await penalties(w, s)
    expect(p.strikes).toHaveLength(0)
    expect(p.deductions).toHaveLength(0)
    expect((await sql(`select state, walker_id from public.shifts where id = $1`, [s])).rows[0]).toEqual({ state: 'open', walker_id: null })
  })

  it('costs $10 and a strike under 24 hours, whatever reason is passed', async () => {
    const w = await approvedWalker('Late')
    const s = await claimed(w, 10)
    const cfg = await getConfig()
    const quote = await releasePreview(w, s, cfg)
    expect(quote).toMatchObject({ penalized: true, deductionCents: 1000, strike: true })
    // 0010 let any reason other than 'walker' skip the penalty. The walker's own release always pays.
    const r = await rpc(w, 'release_shift', [s, 'dog_count_changed'])
    expect(r).toMatchObject({ ok: true, data: { penalized: true, deactivated: false } })
    const p = await penalties(w, s)
    expect(p.strikes).toMatchObject([{ kind: 'late_cancel', voided_at: null }])
    expect(p.deductions).toMatchObject([{ amount_cents: 1000, reason: 'late_cancel', waived_at: null }])
  })

  it('needs a reason from the form', async () => {
    const w = await approvedWalker('NoReason')
    const s = await claimed(w, 40)
    signInAs(w)
    const r = await releaseShiftAction({}, fd({ shiftId: s }))
    expect(r.ok).toBe(false)
    expect(r.errors?.reason).toBeTruthy()
  })

  it('is waived when another walker claims it 3 hours before the start', async () => {
    const w = await approvedWalker('Waived')
    const other = await approvedWalker('Rescuer')
    const s = await claimed(w, 3)
    expect((await rpc(w, 'release_shift', [s, 'sick'])).data.penalized).toBe(true)
    expect((await rpc(other, 'claim_shift', [s, 'board'])).ok).toBe(true)
    const p = await penalties(w, s)
    expect(p.strikes[0].void_reason).toBe('auto_waiver_reclaimed')
    expect(p.deductions[0].waived_at).not.toBeNull()
    const cfg = await getConfig()
    const standing = await loadStanding(w, cfg)
    expect(standing.summary.active).toBe(0)
  })

  it('is not waived when the re-claim comes 1 hour before the start', async () => {
    const w = await approvedWalker('TooLate')
    const other = await approvedWalker('LateRescuer')
    const s = await claimed(w, 1)
    expect((await rpc(w, 'release_shift', [s, 'transport'])).data.penalized).toBe(true)
    expect((await rpc(other, 'claim_shift', [s, 'board'])).ok).toBe(true)
    const p = await penalties(w, s)
    expect(p.strikes[0].voided_at).toBeNull()
    expect(p.deductions[0].waived_at).toBeNull()
  })

  it('does not waive a strike when the same walker takes the walk back', async () => {
    const w = await approvedWalker('Boomerang')
    const s = await claimed(w, 5)
    expect((await rpc(w, 'release_shift', [s, 'other'])).data.penalized).toBe(true)
    expect((await rpc(w, 'claim_shift', [s, 'board'])).ok).toBe(true)
    expect((await penalties(w, s)).strikes[0].voided_at).toBeNull()
  })

  it('cannot be done for someone else', async () => {
    const w = await approvedWalker('Holder')
    const stranger = await approvedWalker('Stranger')
    const s = await claimed(w, 48)
    expect(await rpc(stranger, 'release_shift', [s, 'schedule'])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})

describe('three strikes in 60 days', () => {
  it('a third strike deactivates the walker and frees their other walks', async () => {
    const w = await approvedWalker('Third')
    await sql(`insert into public.strikes (walker_id, kind, created_at) values ($1, 'late_cancel', now() - interval '20 days'), ($1, 'no_show', now() - interval '5 days')`, [w])
    const keep1 = await claimed(w, 72)
    const keep2 = await claimed(w, 96)
    const late = await claimed(w, 6)
    signInAs(w)
    const r = await releaseShiftAction({}, fd({ shiftId: late, reason: 'sick' }))
    expect(r).toMatchObject({ ok: true, penalized: true, deactivated: true })
    expect((await sql(`select status, deactivation_reason from public.profiles where id = $1`, [w])).rows[0]).toEqual({ status: 'deactivated', deactivation_reason: 'three_strikes' })
    for (const s of [keep1, keep2]) {
      const row = (await sql(`select state, walker_id, locked_pay_cents from public.shifts where id = $1`, [s])).rows[0]
      expect(row).toEqual({ state: 'open', walker_id: null, locked_pay_cents: null })
    }
    // Deactivated: the board and claims are closed.
    expect(await rpc(w, 'claim_shift', [keep1, 'board'])).toMatchObject({ ok: false, code: 'DEACTIVATED' })
    const cfg = await getConfig()
    expect((await loadStanding(w, cfg)).summary.level).toBe('deactivated')
  })

  it('a strike from 61 days ago does not count', async () => {
    const w = await approvedWalker('OldStrikes')
    await sql(`insert into public.strikes (walker_id, kind, created_at) values ($1, 'late_cancel', now() - interval '61 days'), ($1, 'late_cancel', now() - interval '10 days')`, [w])
    const s = await claimed(w, 8)
    const r = await rpc(w, 'release_shift', [s, 'schedule'])
    expect(r.data).toEqual({ penalized: true, deactivated: false })
    expect((await sql(`select status from public.profiles where id = $1`, [w])).rows[0].status).toBe('active')
    const cfg = await getConfig()
    const st = await loadStanding(w, cfg)
    expect(st.summary.active).toBe(2)
    expect(st.summary.level).toBe('final')
  })

  it('a voided strike does not count', async () => {
    const w = await approvedWalker('Voided')
    await sql(
      `insert into public.strikes (walker_id, kind, created_at, voided_at, void_reason) values ($1, 'no_show', now() - interval '3 days', now(), 'appeal upheld')`,
      [w],
    )
    await sql(`insert into public.strikes (walker_id, kind, created_at) values ($1, 'late_cancel', now() - interval '2 days')`, [w])
    const s = await claimed(w, 4)
    expect((await rpc(w, 'release_shift', [s, 'schedule'])).data.deactivated).toBe(false)
    expect((await sql(`select status from public.profiles where id = $1`, [w])).rows[0].status).toBe('active')
  })

  it('walkers cannot write or clear their own strikes', async () => {
    const w = await approvedWalker('Sneaky')
    await sql(`insert into public.strikes (walker_id, kind) values ($1, 'late_cancel')`, [w])
    await refused(as(w, (c) => c.query(`insert into public.strikes (walker_id, kind) values ($1, 'late_cancel')`, [w])))
    await as(w, (c) => c.query(`update public.strikes set voided_at = now(), void_reason = 'me' where walker_id = $1`, [w]))
    await as(w, (c) => c.query(`delete from public.strikes where walker_id = $1`, [w]))
    expect((await sql(`select count(*)::int n from public.strikes where walker_id = $1 and voided_at is null`, [w])).rows[0].n).toBe(1)
  })
})

describe('no-show sweep', () => {
  it('marks a missed walk, charges $25 and gives a strike', async () => {
    const w = await approvedWalker('Missed')
    const s = await openShift(home.hh, home.dog, -0.5, {
      state: 'claimed',
      walker_id: w,
      claimed_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
      claim_source: 'board',
      locked_pay_cents: 1167,
      locked_rate_cents_per_hr: 2000,
    })
    const r = await runNoShowJob()
    expect('skipped' in r).toBe(false)
    expect((r as { marked: number }).marked).toBeGreaterThanOrEqual(1)
    expect((await sql(`select state from public.shifts where id = $1`, [s])).rows[0].state).toBe('no_show')
    const p = await penalties(w, s)
    expect(p.deductions).toMatchObject([{ amount_cents: 2500, reason: 'no_show' }])
    expect(p.strikes).toMatchObject([{ kind: 'no_show' }])
    // A second sweep finds nothing new for this walk.
    await runNoShowJob()
    expect((await penalties(w, s)).strikes).toHaveLength(1)
  })

  it('leaves a walk alone inside the grace minutes', async () => {
    const w = await approvedWalker('Running')
    const s = await openShift(home.hh, home.dog, -0.1, { state: 'claimed', walker_id: w, claimed_at: new Date().toISOString(), claim_source: 'board' })
    await runNoShowJob()
    expect((await sql(`select state from public.shifts where id = $1`, [s])).rows[0].state).toBe('claimed')
    // Tidy: mark it arrived so later sweeps in this run leave it alone.
    await sql(`update public.shifts set arrived_at = now() where id = $1`, [s])
  })
})
