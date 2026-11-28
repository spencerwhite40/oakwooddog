import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { addLocalDays, localDate, zonedToUtc } from '@opc/core'
import { approvedWalker, as, ownerWithDog, openShift, pool, refused, rpc, sql } from '../../../packages/db/test/helpers'

// Walker web (Phase 3): the board never leaks the address, the board stays locked until the agreement
// and training are done, the quiz is graded on the server, availability changes flag stranded walks
// (G1), earnings read back, auto-book picks one walker per walk, and the unclaimed sweep acts once.

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.7.7.7' }),
}))
class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { getConfig, clearConfigCache } = await import('@/lib/config')
const { loadBoard } = await import('@/lib/walkerBoard')
const { loadWalkerStatus, onboardingChecklist } = await import('@/lib/walker')
const { loadTraining } = await import('@/lib/walkerTraining')
const { loadAvailability } = await import('@/lib/walkerAvailability')
const { loadEarnings, loadPayDetail, earningsCsv, weekOf } = await import('@/lib/walkerEarnings')
const { runAutoBookJob, runUnclaimedJob } = await import('@/lib/walkerJobs')
const { quizQuestions, trainingModules, publicQuiz } = await import('@/content/training')
const actions = await import('@/server/walkerActions')
const { walkerTabFor, WALKER_MORE } = await import('@/components/walker/nav')

const signInAs = (uid: string) => {
  jar.clear()
  jar.set(DEV_COOKIE, signDev(uid))
}
const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x)
  return f
}
const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}
/** An approved walker who has not signed or trained yet. */
async function newWalker(first: string, opts: { signed?: boolean } = {}) {
  const w = await approvedWalker(first)
  await sql(`update public.walker_profiles set training_completed_at = null, training_version = null where user_id = $1`, [w])
  if (!opts.signed) await sql(`update public.walker_profiles set agreement_version = null, agreement_signed_at = null where user_id = $1`, [w])
  return w
}
/** A local time on a day `days` ahead, in Oakwood's time zone. */
const localAt = (days: number, hhmm: string) => zonedToUtc(addLocalDays(localDate(new Date()), days), hhmm)
const hoursTo = (d: Date) => (d.getTime() - Date.now()) / 3600_000

let home: Awaited<ReturnType<typeof ownerWithDog>>
beforeAll(async () => {
  home = await ownerWithDog('BoardOwner')
  await sql(`insert into public.home_access (household_id, method, parking_notes) values ($1, 'lockbox', 'Drive') on conflict (household_id) do update set method = 'lockbox'`, [home.hh])
})

describe('the open board never returns address or access fields', () => {
  it('has no address, contact, access or price columns', async () => {
    const w = await approvedWalker('Viewer')
    const s = await openShift(home.hh, home.dog, 30)
    const res = await as(w, (c) => c.query(`select * from public.board_shifts()`))
    const cols = res.fields.map((f) => f.name)
    expect(cols.length).toBeGreaterThan(5)
    for (const c of cols) expect(c).not.toMatch(/address|street|zip|lat|lng|phone|email|owner|household|access|lockbox|key|code_|door|garage|alarm|customer|price|fee|instructions/)
    expect(res.rows.map((r) => r.id)).toContain(s)
    const text = JSON.stringify(res.rows)
    expect(text).not.toContain('1 Oak Ave')
    expect(text).not.toContain('lockbox')
    expect(text).not.toContain('Drive')
    const cfg = await getConfig()
    const view = JSON.stringify(await loadBoard(w, cfg))
    expect(view).not.toContain('1 Oak Ave')
    expect(view).not.toContain('2800')
  })

  it('saves a walk to favorites from the board', async () => {
    const w = await approvedWalker('Fan')
    const s = await openShift(home.hh, home.dog, 45)
    signInAs(w)
    await actions.toggleFavoriteAction(fd({ shiftId: s, on: '1' }))
    const cfg = await getConfig()
    expect((await loadBoard(w, cfg)).find((r) => r.id === s)?.favorite).toBe(true)
    await actions.toggleFavoriteAction(fd({ shiftId: s, on: '0' }))
    expect((await loadBoard(w, cfg)).find((r) => r.id === s)?.favorite).toBe(false)
    await actions.toggleFavoriteAction(fd({ shiftId: '00000000-0000-4000-8000-000000000000', on: '1' }))
  })

  it('walkers cannot read open shifts, households or access rows directly', async () => {
    const w = await approvedWalker('Peeker')
    const s = await openShift(home.hh, home.dog, 30)
    const rows = await as(w, async (c) => ({
      shift: (await c.query(`select id from public.shifts where id = $1`, [s])).rows,
      hh: (await c.query(`select id from public.households where id = $1`, [home.hh])).rows,
      access: (await c.query(`select household_id from public.home_access where household_id = $1`, [home.hh])).rows,
    }))
    expect(rows).toEqual({ shift: [], hh: [], access: [] })
  })
})

describe('the board is locked until the agreement and training are done', () => {
  it('stays empty and refuses claims at each step, then opens', async () => {
    const w = await newWalker('Rookie')
    const s = await openShift(home.hh, home.dog, 50)
    const cfg = await getConfig()
    signInAs(w)

    expect(await loadBoard(w, cfg)).toEqual([])
    expect(await rpc(w, 'claim_shift', [s, 'board'])).toMatchObject({ ok: false, code: 'AGREEMENT_REQUIRED' })
    expect(onboardingChecklist((await loadWalkerStatus(w, cfg))!).complete).toBe(false)

    // A walker cannot just mark the agreement or training done under RLS.
    await refused(as(w, (c) => c.query(`update public.walker_profiles set agreement_version = 1, training_completed_at = now(), training_version = 1 where user_id = $1`, [w])))

    // Sign: name, version and IP are stored.
    expect((await actions.signAgreementAction({}, fd({ version: '1', name: 'R', agree: 'on' }))).errors?.name).toBeTruthy()
    expect((await actions.signAgreementAction({}, fd({ version: '1', name: 'Rookie Walker' }))).errors?.agree).toBeTruthy()
    expect(await redirectOf(actions.signAgreementAction({}, fd({ version: '1', name: 'Rookie Walker', agree: 'on' })))).toBe('/walker?signed=1')
    const signed = (await sql(`select agreement_version, agreement_signed_name, agreement_signed_ip from public.walker_profiles where user_id = $1`, [w])).rows[0]
    expect(signed).toEqual({ agreement_version: 1, agreement_signed_name: 'Rookie Walker', agreement_signed_ip: '10.7.7.7' })

    expect(await loadBoard(w, cfg)).toEqual([])
    expect(await rpc(w, 'claim_shift', [s, 'board'])).toMatchObject({ ok: false, code: 'TRAINING_REQUIRED' })

    // Training: read every module, then pass the quiz.
    for (const m of trainingModules(cfg)) expect(await redirectOf(actions.markModuleReadAction({}, fd({ module: m.key })))).toMatch(/^\/walker\/training\//)
    const answers = Object.fromEntries(quizQuestions(cfg).map((q) => [q.id, String(q.answer)]))
    const pass = await actions.submitQuizAction({}, fd(answers))
    expect(pass).toMatchObject({ ok: true, passed: true, scorePct: 100 })

    expect((await loadBoard(w, cfg)).map((r) => r.id)).toContain(s)
    expect(onboardingChecklist((await loadWalkerStatus(w, cfg))!).complete).toBe(true)
    expect((await rpc(w, 'claim_shift', [s, 'board'])).ok).toBe(true)
  })

  it('a new agreement version locks the board until they sign again', async () => {
    const w = await approvedWalker('Resigner')
    const s = await openShift(home.hh, home.dog, 55)
    const cfg = await getConfig()
    await sql(`update public.config set value = jsonb_set(value, '{walkerAgreementVersion}', '2') where key = 'legal'`)
    try {
      expect(await loadBoard(w, cfg)).toEqual([])
      expect(await rpc(w, 'claim_shift', [s, 'board'])).toMatchObject({ ok: false, code: 'AGREEMENT_REQUIRED' })
      expect((await loadWalkerStatus(w, cfg))?.agreementCurrent).toBe(false)
      signInAs(w)
      expect((await actions.signAgreementAction({}, fd({ version: '1', name: 'Re Signer', agree: 'on' }))).ok).toBe(false)
      expect(await redirectOf(actions.signAgreementAction({}, fd({ version: '2', name: 'Re Signer', agree: 'on' })))).toBe('/walker?signed=1')
      expect((await loadBoard(w, cfg)).map((r) => r.id)).toContain(s)
    } finally {
      await sql(`update public.config set value = jsonb_set(value, '{walkerAgreementVersion}', '1') where key = 'legal'`)
    }
  })

  it('a pending walker sees nothing', async () => {
    const w = await approvedWalker('Pending')
    await sql(`update public.profiles set status = 'pending' where id = $1`, [w])
    await sql(`update public.walker_profiles set approved_at = null where user_id = $1`, [w])
    await openShift(home.hh, home.dog, 40)
    expect(await loadBoard(w, await getConfig())).toEqual([])
  })
})

describe('training quiz (WP-3.14)', () => {
  it('needs every module read first', async () => {
    const w = await newWalker('Skipper')
    signInAs(w)
    const answers = Object.fromEntries(quizQuestions(await getConfig()).map((q) => [q.id, String(q.answer)]))
    const r = await actions.submitQuizAction({}, fd(answers))
    expect(r.ok).toBe(false)
    expect((await sql(`select count(*)::int n from public.training_attempts where walker_id = $1`, [w])).rows[0].n).toBe(0)
  })

  it('a fail keeps the board locked, waits before a retake, and a later pass unlocks it', async () => {
    const w = await newWalker('Retaker', { signed: true })
    const cfg = await getConfig()
    signInAs(w)
    for (const m of trainingModules(cfg)) await redirectOf(actions.markModuleReadAction({}, fd({ module: m.key })))
    const qs = quizQuestions(cfg)
    // Answer a third wrong: 66% is under the 80% pass mark.
    const some = Object.fromEntries(qs.map((q, i) => [q.id, String(i % 3 === 0 ? (q.answer + 1) % q.options.length : q.answer)]))
    const fail = await actions.submitQuizAction({}, fd(some))
    expect(fail).toMatchObject({ ok: false, passed: false })
    expect(fail.scorePct).toBeLessThan(cfg.training.passPct)
    expect(fail.wrong?.length).toBe(4)
    expect((await loadWalkerStatus(w, cfg))?.claimBlock).toBe('TRAINING_REQUIRED')

    const right = Object.fromEntries(qs.map((q) => [q.id, String(q.answer)]))
    const tooSoon = await actions.submitQuizAction({}, fd(right))
    expect(tooSoon.ok).toBe(false)
    expect(tooSoon.retakeAt).toBeTruthy()

    // Move the last attempt back past the wait.
    await sql(`update public.training_attempts set created_at = now() - interval '11 minutes' where walker_id = $1`, [w])
    expect(await actions.submitQuizAction({}, fd(right))).toMatchObject({ ok: true, passed: true })
    expect((await loadWalkerStatus(w, cfg))?.claimBlock).toBeNull()
  })

  it('unanswered questions are field errors, and the page never gets the answer key', async () => {
    const w = await newWalker('Blank')
    signInAs(w)
    const r = await actions.submitQuizAction({}, fd({}))
    expect(r.ok).toBe(false)
    expect(Object.keys(r.errors ?? {})).toHaveLength(12)
    for (const q of publicQuiz(await getConfig())) expect(q).not.toHaveProperty('answer')
  })

  it('a walker cannot record their own pass', async () => {
    const w = await newWalker('Forger')
    await refused(rpc(w, 'system_record_training_attempt', [w, 1, 100]))
    await refused(as(w, (c) => c.query(`insert into public.training_attempts (walker_id, version, score_pct, passed) values ($1, 1, 100, true)`, [w])))
  })

  it('a new training version reopens the quiz and locks the board', async () => {
    const w = await approvedWalker('Veteran')
    await sql(`update public.config set value = jsonb_set(value, '{version}', '2') where key = 'training'`)
    clearConfigCache()
    try {
      const cfg = await getConfig()
      expect(cfg.training.version).toBe(2)
      expect((await loadWalkerStatus(w, cfg))?.claimBlock).toBe('TRAINING_REQUIRED')
      const t = await loadTraining(w, cfg)
      expect(t.passed).toBe(false)
      expect(t.allRead).toBe(false)
    } finally {
      await sql(`update public.config set value = jsonb_set(value, '{version}', '1') where key = 'training'`)
      clearConfigCache()
    }
  })
})

describe('availability (W-08) and stranded walks (G1)', () => {
  const allWeek = (start: string, end: string, skip: number[] = []) =>
    Object.fromEntries([0, 1, 2, 3, 4, 5, 6].filter((d) => !skip.includes(d)).flatMap((d) => [[`w-${d}-0-start`, start], [`w-${d}-0-end`, end]]))
  const rules = {
    maxDogs: '2',
    maxSizeClass: 'giant',
    'ab-services': ['walk30', 'walk60'],
    'ab-minRate': '20',
    'ab-maxMiles': '3',
    'ab-maxDogs': '2',
    'ab-maxSize': 'giant',
    'ab-earliest': '2',
    'ab-maxPerDay': '4',
    'ab-onlyAvail': 'on',
  }

  it('saves and reads back windows, limits and auto-book rules', async () => {
    const w = await approvedWalker('Planner')
    signInAs(w)
    const r = await actions.saveAvailabilityAction({}, fd({ ...allWeek('08:00', '12:00'), 'w-1-1-start': '14:00', 'w-1-1-end': '18:00', ...rules, 'ab-enabled': 'on' }))
    expect(r).toMatchObject({ ok: true })
    const a = await loadAvailability(w, await getConfig())
    expect(a.windows).toHaveLength(8)
    expect(a.windows.filter((x) => x.weekday === 1)).toEqual([
      { weekday: 1, start: '08:00', end: '12:00' },
      { weekday: 1, start: '14:00', end: '18:00' },
    ])
    expect(a.autoBook).toMatchObject({ enabled: true, minRateCentsPerHr: 2000, serviceCodes: ['walk30', 'walk60'], maxShiftsPerDay: 4 })
    // Leave this walker out of the auto-book run below.
    await sql(`update public.auto_book_rules set enabled = false where walker_id = $1`, [w])
  })

  it('ties errors to their fields', async () => {
    const w = await approvedWalker('Typo')
    signInAs(w)
    const r = await actions.saveAvailabilityAction({}, fd({ 'w-2-0-start': '12:00', 'w-2-0-end': '09:00', 'w-3-0-start': '09:00', 'w-3-0-end': '12:00', 'w-3-1-start': '11:00', 'w-3-1-end': '13:00', ...rules, 'ab-services': [], 'ab-minRate': 'abc' }))
    expect(r.ok).toBe(false)
    expect(Object.keys(r.errors ?? {})).toEqual(expect.arrayContaining(['w-2-0-end', 'w-3-1-start', 'ab-services', 'ab-minRate']))
  })

  it('lists walks a narrower schedule would leave without a walker, then opens one admin task each', async () => {
    const w = await approvedWalker('OnlyOne')
    signInAs(w)
    expect((await actions.saveAvailabilityAction({}, fd({ ...allWeek('08:00', '20:00'), ...rules }))).ok).toBe(true)
    // 19:00 is outside every other walker's hours in this run, so this walker is the only one who fits.
    const start = localAt(3, '19:00')
    const s = await openShift(home.hh, home.dog, hoursTo(start))
    const weekday = new Date(start.toLocaleString('en-US', { timeZone: 'America/New_York' })).getDay()
    const narrower = fd({ ...allWeek('08:00', '20:00', [weekday]), ...rules })
    const ask = await actions.saveAvailabilityAction({}, narrower)
    expect(ask.ok).toBe(false)
    expect(ask.needsConfirm).toBe(true)
    expect(ask.stranded?.map((x) => x.id)).toContain(s)
    // Nothing saved yet.
    expect((await loadAvailability(w, await getConfig())).windows).toHaveLength(7)
    narrower.set('confirm', 'yes')
    expect((await actions.saveAvailabilityAction({}, narrower)).ok).toBe(true)
    expect((await loadAvailability(w, await getConfig())).windows).toHaveLength(6)
    const tasks = async () => (await sql(`select count(*)::int n from public.admin_tasks where kind = 'walker_change_stranded' and shift_id = $1 and status = 'open'`, [s])).rows[0].n
    expect(await tasks()).toBe(1)
    await actions.saveAvailabilityAction({}, narrower)
    expect(await tasks()).toBe(1)
    await sql(`update public.shifts set state = 'cancelled', cancelled_at = now(), cancelled_by = 'admin', cancel_reason = 'test' where id = $1`, [s])
  })
})

describe('earnings (W-09, W-10)', () => {
  it('adds up the week, takes off deductions, and exports CSV', async () => {
    const w = await approvedWalker('Earner')
    const cfg = await getConfig()
    const done = await openShift(home.hh, home.dog, -3, {
      state: 'complete',
      walker_id: w,
      claimed_at: new Date(Date.now() - 50 * 3600_000).toISOString(),
      completed_at: new Date().toISOString(),
      locked_pay_cents: 1400,
      locked_rate_cents_per_hr: 2400,
    })
    await sql(`insert into public.payout_lines (walker_id, shift_id, pay_cents, kind, earned_on) values ($1, $2, 1400, 'shift', (now() at time zone 'America/New_York')::date)`, [w, done])
    await sql(`insert into public.deductions (walker_id, amount_cents, reason) values ($1, 1000, 'late_cancel'), ($1, 2500, 'no_show')`, [w])
    await sql(`update public.deductions set waived_at = now(), waived_reason = 'test' where walker_id = $1 and reason = 'no_show'`, [w])
    const e = await loadEarnings(w, weekOf(undefined, new Date(), cfg.timezone), cfg)
    expect(e).toMatchObject({ grossCents: 1400, deductionCents: 1000, netCents: 400, walks: 1, pendingCents: 1400, paidCents: 0 })
    expect(e.yearToDateCents).toBe(400)
    expect(e.nextWeek).toBeNull()
    const csv = await earningsCsv(w, new Date().getFullYear(), cfg)
    expect(csv.split('\r\n')[0]).toBe('Date,Type,Service,Amount (USD),Status')
    expect(csv).toContain('Walk,')
    expect(csv).toContain('14.00,pending')
    expect(csv).toContain('-10.00')
    expect(csv).not.toContain('-25.00')
    const p = await loadPayDetail(w, done, cfg)
    expect(p).toMatchObject({ totalCents: 1400, lockedPayCents: 1400 })
    expect(p?.breakdown?.rateCentsPerHr).toBe(2400)
    // Another walker gets nothing for it.
    expect(await loadPayDetail(await approvedWalker('Nosy'), done, cfg)).toBeNull()
  })

  it('a weekly view never runs into the future', () => {
    const now = new Date('2026-11-28T15:00:00Z')
    expect(weekOf('2030-01-01', now, 'America/New_York')).toBe('2026-11-23')
    expect(weekOf('nonsense', now, 'America/New_York')).toBe('2026-11-23')
    expect(weekOf('2026-11-12', now, 'America/New_York')).toBe('2026-11-09')
  })
})

describe('navigation', () => {
  it('puts the five tabs and the built More items in place', () => {
    expect(walkerTabFor('/walker')).toBe('today')
    expect(walkerTabFor('/walker/board?day=x')).toBe('board')
    expect(walkerTabFor('/walker/shifts/abc')).toBe('shifts')
    expect(walkerTabFor('/walker/earnings/abc')).toBe('earnings')
    expect(walkerTabFor('/walker/standing')).toBe('more')
    expect(WALKER_MORE.map((m) => m.href)).not.toEqual(expect.arrayContaining(['/walker/messages', '/walker/demo', '/walker/help']))
  })
})

describe('unclaimed sweep (WP-3.16)', () => {
  it('alerts and notices once, however often it runs, and skips while another run holds the lock', async () => {
    const s = await openShift(home.hh, home.dog, 2)
    const first = await runUnclaimedJob()
    expect('skipped' in first).toBe(false)
    await runUnclaimedJob()
    const out = async (kind: string) => (await sql(`select count(*)::int n from public.notification_outbox where kind = $1 and data->>'shift_id' = $2`, [kind, s])).rows[0].n
    expect(await out('unclaimed_alert')).toBe(1)
    expect(await out('unclaimed_notice')).toBe(1)
    const row = (await sql(`select state, admin_alerted_at is not null as a, owner_noticed_at is not null as n from public.shifts where id = $1`, [s])).rows[0]
    expect(row).toEqual({ state: 'open', a: true, n: true })

    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`select pg_advisory_xact_lock(hashtextextended('job:unclaimed', 0))`)
      expect(await runUnclaimedJob()).toEqual({ skipped: true })
      await c.query('rollback')
    } finally {
      c.release()
    }
  })

  it('cancels with a full credit 60 minutes out', async () => {
    const s = await openShift(home.hh, home.dog, 0.5)
    await runUnclaimedJob()
    const row = (await sql(`select state, cancel_reason, cancel_credit_cents from public.shifts where id = $1`, [s])).rows[0]
    expect(row).toEqual({ state: 'cancelled', cancel_reason: 'unclaimed', cancel_credit_cents: 2800 })
  })
})

describe('auto-book with 10 walkers (WP-3.8)', () => {
  const ruleWalkers: string[] = []
  afterAll(async () => {
    await sql(`update public.auto_book_rules set enabled = false where walker_id = any ($1::uuid[])`, [ruleWalkers])
  })

  it('gives each walk to one walker through the claim path, and respects the minimum pay', async () => {
    for (let i = 0; i < 10; i++) {
      const w = await approvedWalker(`Auto${i}`)
      ruleWalkers.push(w)
      for (let d = 0; d < 7; d++)
        await sql(`insert into public.availability (walker_id, weekday, start_local_time, end_local_time) values ($1, $2, '06:00', '22:00')`, [w, d])
      await sql(
        `insert into public.auto_book_rules (walker_id, enabled, min_rate_cents_per_hr, max_shifts_per_day) values ($1, true, $2, 1)`,
        [w, i === 0 ? 2900 : 2000],
      )
    }
    const picky = ruleWalkers[0]!
    const shifts = [] as string[]
    for (const t of ['09:00', '12:00', '15:00']) shifts.push(await openShift(home.hh, home.dog, hoursTo(localAt(4, t))))
    const r = await runAutoBookJob()
    expect('skipped' in r).toBe(false)
    const rows = (await sql(`select id, state, walker_id, claim_source from public.shifts where id = any ($1::uuid[])`, [shifts])).rows
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row.state).toBe('claimed')
      expect(row.claim_source).toBe('auto_book')
      expect(ruleWalkers).toContain(row.walker_id)
      expect(row.walker_id).not.toBe(picky)
    }
    // One a day each: three different walkers.
    expect(new Set(rows.map((x) => x.walker_id)).size).toBe(3)
    for (const row of rows) {
      const n = (await sql(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'auto_booked' and data->>'shift_id' = $2`, [row.walker_id, row.id])).rows[0].n
      expect(n).toBe(1)
      const events = (await sql(`select count(*)::int n from public.shift_events where shift_id = $1 and to_state = 'claimed'`, [row.id])).rows[0].n
      expect(events).toBe(1)
    }
    // Running again books nothing twice.
    await runAutoBookJob()
    const again = (await sql(`select count(distinct walker_id)::int n from public.shifts where id = any ($1::uuid[])`, [shifts])).rows[0].n
    expect(again).toBe(3)
  })
})
