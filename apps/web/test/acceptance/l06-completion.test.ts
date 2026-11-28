import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { claimAs, newWalker, one, q, readyOwner, shiftAt, walkThrough } from './fixtures'

// L6 Completion: the route and photos are saved, a payout line is made, the chat closes 24 hours after the
// walk, the owner rates the walker, and no tip option exists anywhere (database columns, server inputs and
// every screen's source). The chat uses the database clock, so "24 hours later" moves the walk's times back.

const { threadForShift, sendMessage } = await import('@/server/chat')
const { rateWalk, loadWalk } = await import('@/server/ownerWalks')
const { getConfig } = await import('@/lib/config')

const ROOT = join(__dirname, '../../../..')

describe('L6 completion', () => {
  it('saves the route, photos and pay line, closes chat after 24 hours, and takes the owner rating', async () => {
    const cfg = await getConfig()
    expect(cfg.chat.closeHoursAfterWalk).toBe(24)
    const owner = await readyOwner()
    const w = await newWalker()
    const walker = { userId: w, role: 'walker' as const, status: 'active' as const, email: null, firstName: 'Wally' }
    const shift = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + 50 * 3_600_000))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })
    const locked = (await one(`select locked_pay_cents from public.shifts where id = $1`, [shift])).locked_pay_cents
    await walkThrough(shift, w, owner.dogs)

    // Route and photos.
    const summary = await one(`select distance_m, duration_s, polyline from public.walk_summaries where shift_id = $1`, [shift])
    expect(summary.polyline).toBeTruthy()
    expect(summary.distance_m).toBeGreaterThan(0)
    expect((await q(`select kind from public.walk_updates where shift_id = $1 order by submitted_at`, [shift])).map((r) => r.kind)).toEqual(['halfway', 'dropoff'])
    const view = await loadWalk(owner.session, shift)
    expect(view).toBeTruthy()

    // Pay line at the locked pay.
    expect(await q(`select walker_id, pay_cents, kind from public.payout_lines where shift_id = $1`, [shift])).toEqual([{ walker_id: w, pay_cents: locked, kind: 'shift' }])

    // Chat: open now, closed 24 hours after the walk.
    const thread = await threadForShift(owner.session, shift)
    expect(thread).toBeTruthy()
    const times = await one(`select t.closes_at, s.dropoff_at from public.chat_threads t join public.shifts s on s.id = t.shift_id where t.shift_id = $1`, [shift])
    expect(new Date(times.closes_at).getTime() - new Date(times.dropoff_at).getTime()).toBe(24 * 3_600_000)
    expect(await sendMessage(owner.session, { threadId: thread, body: 'Thank you so much!' })).toMatchObject({ ok: true })
    expect(await sendMessage(walker, { threadId: thread, body: 'My pleasure.' })).toMatchObject({ ok: true })
    // A minute past the 24 hours.
    await q(`update public.shifts set dropoff_at = dropoff_at - interval '24 hours 1 minute', completed_at = completed_at - interval '24 hours 1 minute' where id = $1`, [shift])
    await q(`update public.chat_threads set closes_at = closes_at - interval '24 hours 1 minute' where shift_id = $1`, [shift])
    expect(await sendMessage(owner.session, { threadId: thread, body: 'One more thing' })).toMatchObject({ ok: false, code: 'CHAT_CLOSED' })
    expect(await sendMessage(walker, { threadId: thread, body: 'Hello?' })).toMatchObject({ ok: false, code: 'CHAT_CLOSED' })

    // The owner rates the walker, once.
    expect(await rateWalk(owner.session, { shiftId: shift, stars: 5, tags: ['On time', 'Friendly'], note: 'Wonderful.' })).toMatchObject({ ok: true })
    expect(await q(`select owner_id, walker_id, stars from public.walker_ratings where shift_id = $1`, [shift])).toEqual([{ owner_id: owner.id, walker_id: w, stars: 5 }])
    expect((await rateWalk(owner.session, { shiftId: shift, stars: 1, tags: [], note: '' })).ok).toBe(false)
  })

  it('has no tip option anywhere', async () => {
    // No column for a tip or gratuity in any table.
    const cols = await q(`select table_name, column_name from information_schema.columns where table_schema = 'public' and (column_name ~* '(^|_)(tip|tips|tipped|gratuity)(_|$)')`)
    expect(cols).toEqual([])
    // No enum value or ledger reason for one either.
    const enums = await q(`select e.enumlabel from pg_enum e where e.enumlabel ~* '(^|_)(tip|tips|gratuity)(_|$)'`)
    expect(enums).toEqual([])
    // The rating takes no money.
    expect(await rateWalk({ userId: '00000000-0000-0000-0000-000000000000', role: 'owner', status: 'active', email: 'x@example.test', firstName: 'X' }, { shiftId: '00000000-0000-0000-0000-000000000000', stars: 5, tipCents: 500 })).toMatchObject({ ok: false })

    // No screen, server action or app screen offers one: scan every tracked source and content file.
    const files = execFileSync('git', ['ls-files', 'apps/web/src', 'apps/web/content', 'apps/walker-app/src', 'apps/walker-app/app', 'packages/ui/src', 'supabase'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((f) => /\.(tsx?|md|mdx|sql|json)$/.test(f))
    expect(files.length).toBeGreaterThan(100)
    const hits: string[] = []
    for (const f of files) {
      readFileSync(join(ROOT, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (!/\b(tips?|tipping|gratuity|gratuities)\b/i.test(line)) return
          // Saying there is no tipping is the point, not an option.
          if (/\bno tip(s|ping)?\b|\bnot? (accept|take|ask for) tips\b|tips? (are|is) not/i.test(line)) return
          hits.push(`${f}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(hits).toEqual([])
  })
})
