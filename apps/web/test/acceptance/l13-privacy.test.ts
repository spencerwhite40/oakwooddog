import { describe, expect, it } from 'vitest'
import { HOME, call, claimAs, key, newWalker, one, q, readyOwner, shiftAt, tok, walkThrough } from './fixtures'
import * as device from '../../../walker-app/src/lib/walkSession'

// L13 Privacy: a simulated approach (the phone's reducer fed readings up to the door) uploads zero location
// points, and the server refuses points sent before arrival; the retention job, on a controllable clock,
// deletes route points, route lines and chat after 12 months (access logs after 24) and keeps the walk.

const { getConfig } = await import('@/lib/config')
const { runRetention } = await import('@/lib/retention')
const { sendMessage, threadForShift } = await import('@/server/chat')
const pointsRoute = await import('@/app/api/walker/shifts/[id]/points/route')

const north = (m: number) => ({ lat: HOME.lat + m / 111_320, lng: HOME.lng })
const months = (n: number, from = new Date()) => {
  const d = new Date(from)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d
}

describe('L13 privacy', () => {
  it('uploads nothing before arrival', async () => {
    const cfg = await getConfig()
    const owner = await readyOwner()
    const w = await newWalker()
    const shift = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + 48 * 3_600_000))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })
    let s = device.newSession({ shiftId: shift, home: HOME, state: 'claimed', durationMin: 30, walkStartedAt: null, halfwayDoneAt: null, routeChosen: true })
    const out: device.Outgoing[] = []
    // A 3 km approach in 10-second steps, stopping 60 m from the door; then the app goes to the background.
    let t = Date.now()
    for (let m = 3000; m >= 60; m -= 30) {
      const r = device.onReading(s, { ...north(m), accuracyM: 5, at: new Date((t += 10_000)) }, cfg)
      s = r.session
      out.push(...r.out)
    }
    out.push(...device.flushPoints(s, new Date(t)).out)
    expect(out).toEqual([])
    expect(s.buffer.points).toEqual([])
    // A client that sent points anyway is refused, and nothing is stored.
    const r = await call(pointsRoute.POST, { token: tok(w), id: shift, key: key(), body: { points: [{ ...north(60), accuracy_m: 5, recorded_at: new Date().toISOString() }] } })
    expect(r.status).toBe(409)
    expect((await one(`select count(*)::int n from public.location_points where shift_id = $1`, [shift])).n).toBe(0)
  })

  it('deletes old route points, route lines and chat on schedule', async () => {
    const cfg = await getConfig()
    expect(cfg.retention).toEqual({ routeMonths: 12, chatMonths: 12 })
    const owner = await readyOwner()
    const w = await newWalker()
    const shift = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + 48 * 3_600_000))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })
    await q(`insert into public.access_reveals (shift_id, walker_id, fields) values ($1, $2, '{lockboxCode}')`, [shift, w])
    await walkThrough(shift, w, owner.dogs)
    const thread = await threadForShift(owner.session, shift)
    expect(await sendMessage(owner.session, { threadId: thread, body: 'Thanks!' })).toMatchObject({ ok: true })
    const count = async () =>
      one(
        `select (select count(*)::int from public.location_points where shift_id = $1) points,
                (select count(*)::int from public.walk_summaries where shift_id = $1 and polyline is not null) lines,
                (select count(*)::int from public.chat_messages m join public.chat_threads t on t.id = m.thread_id where t.shift_id = $1) chat,
                (select count(*)::int from public.access_reveals where shift_id = $1) reveals,
                (select count(*)::int from public.shifts where id = $1) shifts,
                (select count(*)::int from public.payout_lines where shift_id = $1) pay`,
        [shift],
      )
    const start = await count()
    expect(start).toMatchObject({ lines: 1, chat: 1, reveals: 1, shifts: 1, pay: 1 })
    expect(start.points).toBeGreaterThan(0)

    await runRetention(months(11))
    expect(await count()).toEqual(start)
    const at13 = await runRetention(months(13))
    expect(at13.location_points).toBeGreaterThanOrEqual(start.points)
    expect(await count()).toEqual({ ...start, points: 0, lines: 0, chat: 0 })
    await runRetention(months(25))
    expect(await count()).toEqual({ ...start, points: 0, lines: 0, chat: 0, reveals: 0 })
    expect((await one(`select count(*)::int n from public.retention_runs`)).n).toBeGreaterThanOrEqual(3)
  })
})
