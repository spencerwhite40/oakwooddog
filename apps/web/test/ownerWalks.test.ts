import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { as } from '../../../packages/db/test/helpers'
import { at, freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'
import { runWalk } from './walks.fixtures'

const who = vi.hoisted(() => ({ uid: null as string | null }))
vi.mock('@/lib/auth', async (orig) => {
  const real = await orig<typeof import('@/lib/auth')>()
  return { ...real, getSession: async () => (who.uid ? { userId: who.uid, role: 'owner', status: 'active', firstName: 'Olive', email: null } : null) }
})
const sessionFor = (uid: string | null) => void (who.uid = uid)

// WP-5.1 live, WP-5.2 notifications, WP-5.3 report, WP-5.4 list, WP-5.6 rating, WP-5.8 dog rating summary.

const { addLocalDays, localDate } = await import('@opc/core')
const { bookOneOff } = await import('@/server/booking')
const { listWalks, loadWalk, liveData, rateWalk, skipRating, parsePolyline } = await import('@/server/ownerWalks')
const { dispatchOutbox } = await import('@/lib/notify')
const { localWalkPhotoDir, walkPhotoUrl } = await import('@/lib/walkPhotos')
const { GET: livePoll } = await import('@/app/api/owner/walks/[id]/live/route')

const today = localDate(new Date(), 'America/New_York')
let n = 0
async function book(o: Owner) {
  const start = await at(addLocalDays(today, 10 + Math.floor(n / 8)), `${String(9 + (n % 8)).padStart(2, '0')}:00`)
  n++
  const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: false })
  if (!r.ok) throw new Error(r.message)
  return r.shiftId
}

let owner: Owner
let other: Owner
let walker: string
let done: string
beforeAll(async () => {
  walker = await freeWalker()
  owner = await readyOwner()
  other = await readyOwner()
  await saveCard(owner)
  done = await book(owner)
  await runWalk(done, walker, owner)
})
afterAll(retireWalkers)

describe('O-05 walk report (WP-5.3)', () => {
  it('renders every part of a finished walk', async () => {
    const d = await loadWalk(owner.session, done)
    expect(d).not.toBeNull()
    if (!d) return
    expect(d.state).toBe('complete')
    expect(d.walker?.firstName).toBe('Wally')
    expect(d.dogNames).toEqual(['Biscuit'])
    expect(d.summary?.points.length).toBe(4)
    expect(d.summary?.distanceM).toBeGreaterThan(0)
    expect(d.photos.map((p) => p.kind)).toEqual(['halfway', 'dropoff'])
    expect(d.photos[0]!.url).toMatch(new RegExp(`^/api/walk-photos/${done}/halfway\\.jpg`))
    expect(d.walkerNote).toBe('Water bowl filled. Happy pup.')
    expect(d.order?.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(d.priceCents)
    expect(d.steps.every((s) => s.at)).toBe(true)
    expect(d.canRate).toBe(true)
    expect(d.threadId).not.toBeNull()
  })

  it('is not found for another owner', async () => {
    expect(await loadWalk(other.session, done)).toBeNull()
    expect(await loadWalk(other.session, 'not-a-uuid')).toBeNull()
  })

  it('parses the stored route and drops bad points', () => {
    expect(parsePolyline('39.1,-84.2;bad;39.2,-84.3;99,0')).toEqual([
      [39.1, -84.2],
      [39.2, -84.3],
    ])
  })
})

describe('walk photos (P-09)', () => {
  it('serve to the walk’s owner only', async () => {
    const file = join(localWalkPhotoDir(), done, 'halfway.jpg')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]))
    const url = walkPhotoUrl(`${done}/halfway.jpg`)!
    const { GET } = await import('@/app/api/walk-photos/[...path]/route')
    const call = async (uid: string | null) => {
      sessionFor(uid)
      return GET(new Request(`http://localhost${url}`), { params: Promise.resolve({ path: [done, 'halfway.jpg'] }) })
    }
    expect((await call(owner.id)).status).toBe(200)
    expect((await call(other.id)).status).toBe(404)
    expect((await call(null)).status).toBe(401)
    sessionFor(owner.id)
    const tampered = await GET(new Request(`http://localhost/api/walk-photos/${done}/halfway.jpg?e=1&s=x`), { params: Promise.resolve({ path: [done, 'halfway.jpg'] }) })
    expect(tampered.status).toBe(403)
    sessionFor(null)
  })
})

describe('O-04 live walk (WP-5.1)', () => {
  it('shows no position before arrival, even reading the table directly', async () => {
    const s = await book(owner)
    await runWalk(s, walker, owner, 'claimed')
    // A point written before arrival by any path stays hidden from the owner.
    await q(`insert into public.location_points (shift_id, lat, lng, recorded_at) values ($1, 39.7, -84.1, now())`, [s])
    const live = await liveData(owner.session, s)
    expect(live).toMatchObject({ state: 'claimed', points: [], latest: null, current: null })
    const direct = await as(owner.id, async (c) => (await c.query(`select * from public.location_points where shift_id = $1`, [s])).rows)
    expect(direct).toEqual([])
    const viaFn = await as(owner.id, async (c) => (await c.query(`select * from public.owner_live_points($1)`, [s])).rows)
    expect(viaFn).toEqual([])
    await q(`delete from public.location_points where shift_id = $1`, [s])
  })

  it('shows the route, steps and photos once the walker is there', async () => {
    const s = await book(owner)
    await runWalk(s, await freeWalker(), owner, 'halfway')
    const live = await liveData(owner.session, s)
    expect(live?.state).toBe('walking')
    expect(live?.current).toBe('halfway')
    expect(live?.points).toHaveLength(4)
    expect(live?.latest).not.toBeNull()
    expect(live?.photos.map((p) => p.kind)).toEqual(['halfway'])
    // Polling with a since mark returns only newer points but keeps the latest position.
    const later = await liveData(owner.session, s, live!.points.at(-1)!.at)
    expect(later?.points).toEqual([])
    expect(later?.latest?.at).toBe(live!.latest!.at)
    expect(await liveData(other.session, s)).toBeNull()
  })

  it('serves the poll route to the owner and 404s anyone else', async () => {
    sessionFor(owner.id)
    const ok = await livePoll(new Request(`http://localhost/api/owner/walks/${done}/live`), { params: Promise.resolve({ id: done }) })
    expect(ok.status).toBe(200)
    expect((await ok.json()).state).toBe('complete')
    sessionFor(other.id)
    const no = await livePoll(new Request(`http://localhost/api/owner/walks/${done}/live`), { params: Promise.resolve({ id: done }) })
    expect(no.status).toBe(404)
    sessionFor(null)
  })
})

describe('owner notifications (WP-5.2)', () => {
  it('sends exactly one notification per walk event', async () => {
    const o = await readyOwner()
    await saveCard(o)
    const s = await book(o)
    await runWalk(s, await freeWalker(), o)
    // The rating prompt waits 10 minutes; bring it forward.
    await q(`update public.notification_outbox set send_after = now() where user_id = $1`, [o.id])
    for (let i = 0; i < 5; i++) await dispatchOutbox({ limit: 200 })
    const kinds = (await q(`select kind from public.notifications where user_id = $1 and data->>'shift_id' = $2 order by created_at, kind`, [o.id, s])).map((r) => r.kind)
    for (const k of ['walker_confirmed', 'walker_arrived', 'walk_started', 'halfway_update', 'walk_complete', 'rate_walker']) {
      expect(kinds.filter((x) => x === k), k).toHaveLength(1)
    }
  })
})

describe('P-04 rate this walk (WP-5.6)', () => {
  it('takes one rating, refuses a second, and keeps the note from the walker', async () => {
    expect(await rateWalk(owner.session, { shiftId: done, stars: 5, tags: ['On time', 'Great photos'], note: 'Please keep this walker.' })).toEqual({ ok: true, data: true })
    expect(await rateWalk(owner.session, { shiftId: done, stars: 1 })).toMatchObject({ ok: false, code: 'ALREADY_RATED' })
    expect(await rateWalk(other.session, { shiftId: done, stars: 1 })).toMatchObject({ ok: false })
    const asWalker = await as(walker, async (c) => (await c.query(`select * from public.walker_ratings where shift_id = $1`, [done])).rows)
    expect(asWalker).toEqual([])
    const asOther = await as(other.id, async (c) => (await c.query(`select * from public.walker_ratings where shift_id = $1`, [done])).rows)
    expect(asOther).toEqual([])
    const d = await loadWalk(owner.session, done)
    expect(d).toMatchObject({ rating: { stars: 5, tags: ['On time', 'Great photos'] }, canRate: false })
  })

  it('refuses a rating before the walk is done, and remembers a skip', async () => {
    const s = await book(owner)
    expect(await rateWalk(owner.session, { shiftId: s, stars: 4 })).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
    expect(await skipRating(owner.session, { shiftId: s })).toEqual({ ok: true, data: true })
    expect((await loadWalk(owner.session, s))?.ratingSkipped).toBe(true)
    expect(await skipRating(other.session, { shiftId: s })).toMatchObject({ ok: false })
  })
})

describe('owners never see dog ratings (WP-5.7, WP-5.8)', () => {
  it('row-level security hides dog_ratings and the summary from owners', async () => {
    const r = await as(owner.id, async (c) => (await c.query(`select * from public.dog_ratings`)).rows)
    expect(r).toEqual([])
    const v = await as(owner.id, async (c) => (await c.query(`select * from public.dog_rating_summary`)).rows)
    expect(v).toEqual([])
    const mine = await as(walker, async (c) => (await c.query(`select dog_id from public.dog_rating_summary`)).rows)
    expect(mine.length).toBeGreaterThan(0)
  })

  it('matches hand-computed values', async () => {
    const dog = owner.dogs[0]!
    const w2 = await freeWalker()
    await q(`delete from public.dog_ratings where dog_id = $1`, [dog])
    // One finished walk per rating (a dog is rated once per walk).
    const pastWalk = async (daysAgo: number) =>
      (
        await q(
          `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents, state, walker_id)
           select household_id, service_id, tier, now() - make_interval(days => $2), duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents, 'complete', $3
             from public.shifts where id = $1 returning id`,
          [done, daysAgo, walker],
        )
      )[0].id as string
    // Seven ratings, oldest first: the last five are 2, 3, 4, 5, 5 (avg 3.80).
    const rows: [number, string[], string][] = [
      [1, ['pulls'], 'one'],
      [1, ['pulls'], 'two'],
      [2, ['pulls', 'calm'], 'three'],
      [3, ['calm'], 'four'],
      [4, [], 'five'],
      [5, ['calm', 'friendly'], 'six'],
      [5, ['friendly'], 'seven'],
    ]
    for (const [i, [stars, tags, note]] of rows.entries()) {
      await q(`insert into public.dog_ratings (shift_id, dog_id, walker_id, stars, tags, note, created_at) values ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7))`, [
        await pastWalk(30 + i),
        dog,
        i % 2 ? walker : w2,
        stars,
        tags,
        note,
        100 - i,
      ])
    }
    const v = (await q(`select avg_last5, rating_count, tag_counts, latest_notes from public.dog_rating_summary where dog_id = $1`, [dog]))[0]
    expect(Number(v.avg_last5)).toBe(3.8)
    expect(v.rating_count).toBe(7)
    expect(v.tag_counts).toEqual({ pulls: 3, calm: 3, friendly: 2 })
    expect(v.latest_notes).toEqual(['seven', 'six', 'five'])
  })
})

describe('O-06 walks list (WP-5.4)', () => {
  it('splits upcoming and past, groups by week, and filters', async () => {
    const up = await listWalks(owner.session, { tab: 'upcoming' })
    const past = await listWalks(owner.session, { tab: 'past' })
    expect(up?.weeks.flatMap((w) => w.walks).every((w) => ['open', 'claimed', 'arrived', 'walking', 'dropping_off'].includes(w.state))).toBe(true)
    expect(past?.weeks.flatMap((w) => w.walks).map((w) => w.id)).toContain(done)
    for (const w of up!.weeks) expect(w.walks.every((x) => x.start >= `${w.weekOf}`)).toBe(true)
    const card = up!.weeks.flatMap((w) => w.walks).find((w) => w.state === 'open')
    expect(card?.cancel).toMatchObject({ feeCents: 0, band: 'free' })
    const filtered = await listWalks(owner.session, { tab: 'past', status: 'cancelled' })
    expect(filtered?.weeks).toEqual([])
    const byDog = await listWalks(owner.session, { tab: 'past', dog: other.dogs[0] })
    expect(byDog?.weeks).toEqual([])
    const month = done ? (await q(`select to_char(scheduled_start at time zone 'America/New_York', 'YYYY-MM') m from public.shifts where id = $1`, [done]))[0].m : ''
    expect((await listWalks(owner.session, { tab: 'past', month }))?.weeks.flatMap((w) => w.walks).map((w) => w.id)).toContain(done)
    expect(await listWalks(other.session, { tab: 'past' })).toMatchObject({ weeks: [] })
  })
})
