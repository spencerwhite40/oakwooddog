import { describe, expect, it } from 'vitest'
import { ACCESS_KEY, HOME, JPEG, call, claimAs, key, newWalker, one, q, readyOwner, shiftAt, tok } from './fixtures'
import * as device from '../../../walker-app/src/lib/walkSession'

// L5 Walk on a simulated device path. The phone's own reducer (apps/walker-app walkSession) is fed GPS readings
// and its queued steps are sent to the real API routes, as the offline queue does: arrival inside 50 m, the
// access reveal (logged), walk start beyond 100 m, the halfway update at the midpoint, the return and the
// drop-off with a dog rating. The owner gets the arrival, start, halfway and completion notices, and the live
// map shows nothing before arrival.

const { getConfig } = await import('@/lib/config')
const { liveData } = await import('@/server/ownerWalks')
const { encrypt, keyringFromEnv } = await import('@opc/core/crypto')
const { halfwayDueAt } = await import('@opc/core')
const R = {
  access: await import('@/app/api/walker/shifts/[id]/access/route'),
  arrive: await import('@/app/api/walker/shifts/[id]/arrive/route'),
  routeChoice: await import('@/app/api/walker/shifts/[id]/route-choice/route'),
  start: await import('@/app/api/walker/shifts/[id]/start/route'),
  points: await import('@/app/api/walker/shifts/[id]/points/route'),
  photos: await import('@/app/api/walker/shifts/[id]/photos/route'),
  halfway: await import('@/app/api/walker/shifts/[id]/halfway/route'),
  ret: await import('@/app/api/walker/shifts/[id]/return/route'),
  dropoff: await import('@/app/api/walker/shifts/[id]/dropoff/route'),
}

/** A point `m` metres north of the home. */
const north = (m: number) => ({ lat: HOME.lat + m / 111_320, lng: HOME.lng })

describe('L5 walk', () => {
  it('runs a full walk from device readings, with the owner notified and no map before arrival', async () => {
    const cfg = await getConfig()
    expect(cfg.geo).toMatchObject({ arrivalRadiusM: 50, walkStartDistanceM: 100 })
    const owner = await readyOwner()
    const ring = keyringFromEnv({ ACCESS_KEY, ACCESS_KEY_ID: 'k1' })
    await q(
      `insert into public.home_access (household_id, method, lockbox_code_enc) values ($1, 'lockbox', $2)
       on conflict (household_id) do update set method = 'lockbox', lockbox_code_enc = excluded.lockbox_code_enc`,
      [owner.household, encrypt('48213', ring)],
    )
    const w = await newWalker({ first: 'Device' })
    const t = tok(w)
    const shift = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + 48 * 3_600_000))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })
    await q(`update public.shifts set scheduled_start = now() where id = $1`, [shift])

    let s = device.newSession({ shiftId: shift, home: HOME, state: 'claimed', durationMin: 30, walkStartedAt: null, halfwayDoneAt: null, routeChosen: false })
    const sent: string[] = []
    const send = async (o: device.Outgoing) => {
      sent.push(o.kind)
      const route = { arrive: R.arrive, start: R.start, return: R.ret, points: R.points }[o.kind]
      const r = await call(route.POST, { token: t, id: shift, key: key(), body: o.payload })
      expect({ kind: o.kind, ok: r.json.ok, code: r.json.code }).toEqual({ kind: o.kind, ok: true, code: undefined })
      return r
    }
    let clock = Date.now()
    const read = async (m: number, accuracyM = 8) => {
      clock += 10_000
      const step = device.onReading(s, { ...north(m), accuracyM, at: new Date(clock) }, cfg)
      s = step.session
      for (const o of step.out) await send(o)
      return step
    }

    // Approaching from 400 m: nothing is queued or recorded, and the owner's live map is empty even if a point
    // were in the table.
    for (const m of [400, 300, 200, 120, 80]) expect((await read(m)).out).toEqual([])
    expect(s.buffer.points).toEqual([])
    await q(`insert into public.location_points (shift_id, lat, lng, accuracy_m, recorded_at) values ($1, $2, $3, 5, now())`, [shift, HOME.lat, HOME.lng])
    const before = await liveData(owner.session, shift)
    expect(before).toMatchObject({ points: [], latest: null })
    await q(`delete from public.location_points where shift_id = $1`, [shift])

    // Two good readings at 40 m: arrival.
    await read(40)
    const arrival = await read(40)
    expect(arrival.event).toMatchObject({ type: 'arrived', manual: false })
    expect(await one(`select state, manual_arrival from public.shifts where id = $1`, [shift])).toEqual({ state: 'arrived', manual_arrival: false })

    // Access reveal, logged with field names only.
    const access = await call(R.access.POST, { token: t, id: shift, body: {} })
    expect(access.json.data.values.lockboxCode).toBe('48213')
    const reveals = await q(`select walker_id, fields from public.access_reveals where shift_id = $1`, [shift])
    expect(reveals).toEqual([{ walker_id: w, fields: ['lockboxCode'] }])

    // Leaving without a route asks for one; with a route the start goes out beyond 100 m.
    expect((await read(90)).out).toEqual(expect.not.arrayContaining([expect.objectContaining({ kind: 'start' })]))
    const ask = await read(130)
    expect(ask.prompts).toContain('pick_route')
    expect((await call(R.routeChoice.POST, { token: t, id: shift, key: key(), body: { own: true } })).json.ok).toBe(true)
    s = device.routeChosen(s)
    const started = await read(130)
    expect(started.event).toMatchObject({ type: 'walk_started', manual: false })
    const startedAt = new Date(clock)
    const sh = await one(`select state, walk_started_at, halfway_due_at from public.shifts where id = $1`, [shift])
    expect(sh.state).toBe('walking')
    // The server's halfway point is the midpoint of the scheduled 30 minutes, the same rule as the phone's.
    expect(new Date(sh.halfway_due_at).getTime() - new Date(sh.walk_started_at).getTime()).toBe(15 * 60_000)

    // Out on the loop until the midpoint, then the halfway photo and note.
    const due = halfwayDueAt(startedAt, 30).getTime()
    let m = 130
    while (clock + 10_000 < due) await read((m = Math.min(m + 15, 700)))
    clock = due
    const up = await call(R.photos.POST, { token: t, id: shift, key: key(), raw: JPEG })
    expect(up.status).toBe(201)
    expect((await call(R.halfway.POST, { token: t, id: shift, key: key(), body: { photoPath: up.json.data.path, note: 'Biscuit is loving the leaves.' } })).json.ok).toBe(true)
    s = device.halfwaySent(s)

    // Back home: two good readings inside 50 m end the walk and flush the points.
    while (m > 60) await read((m -= 40))
    await read(30)
    const back = await read(25)
    expect(back.event).toMatchObject({ type: 'returned' })
    expect(sent.filter((k) => k !== 'points')).toEqual(['arrive', 'start', 'return'])
    expect(sent).toContain('points')
    const stored = (await one(`select count(*)::int n, min(recorded_at) first from public.location_points where shift_id = $1`, [shift]))
    expect(stored.n).toBeGreaterThan(50)
    const arrivedAt = (await one(`select arrived_at from public.shifts where id = $1`, [shift])).arrived_at
    expect(new Date(stored.first).getTime()).toBeGreaterThanOrEqual(new Date(arrivedAt).getTime())

    // Drop-off with the dog rating.
    const drop = await call(R.dropoff.POST, {
      token: t,
      id: shift,
      key: key(),
      body: { photoPath: up.json.data.path, note: 'Home safe, water bowl filled.', ratings: [{ dogId: owner.dogs[0], stars: 5, tags: ['calm'], note: 'A joy.' }] },
    })
    expect(drop.json.ok).toBe(true)
    expect((await one(`select state from public.shifts where id = $1`, [shift])).state).toBe('complete')
    expect(await q(`select stars, walker_id from public.dog_ratings where shift_id = $1`, [shift])).toEqual([{ stars: 5, walker_id: w }])

    // The owner was told at each step.
    const kinds = (await q(`select kind from public.notification_outbox where user_id = $1 and data ->> 'shift_id' = $2 order by id`, [owner.id, shift])).map((r) => r.kind)
    for (const k of ['walker_arrived', 'walk_started', 'halfway_update', 'walk_complete']) expect(kinds).toContain(k)
    expect(kinds.indexOf('walker_arrived')).toBeLessThan(kinds.indexOf('walk_started'))
    expect(kinds.indexOf('walk_started')).toBeLessThan(kinds.indexOf('halfway_update'))
    expect(kinds.indexOf('halfway_update')).toBeLessThan(kinds.indexOf('walk_complete'))

    // After arrival the owner's map has the route.
    const after = await liveData(owner.session, shift)
    expect(after!.points.length).toBe(stored.n)
  })
})
