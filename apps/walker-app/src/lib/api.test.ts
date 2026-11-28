import { describe, expect, it } from 'vitest'
import { HttpApi, memoryTokenStore } from './api'
import { DemoApi } from './demoApi'

describe('HttpApi', () => {
  it('sends the bearer token and the request key, and refreshes once on a 401', async () => {
    const seen: { url: string; auth: string | null; key: string | null }[] = []
    let fresh = false
    const fetcher = (async (url: string, init?: RequestInit) => {
      const h = new Headers(init?.headers)
      seen.push({ url, auth: h.get('authorization'), key: h.get('idempotency-key') })
      if (url.endsWith('/session/refresh')) {
        fresh = true
        return Response.json({ ok: true, data: { accessToken: 'new', refreshToken: 'r2', expiresAt: 1, session: {} } })
      }
      if (!fresh) return Response.json({ ok: false, code: 'UNAUTHENTICATED', message: 'Sign in again.' }, { status: 401 })
      return Response.json({ ok: true, data: { stored: 1, discarded: 0 } })
    }) as unknown as typeof fetch
    const tokens = memoryTokenStore({ accessToken: 'old', refreshToken: 'r1', expiresAt: 0 })
    const api = new HttpApi('https://example.test/', tokens, fetcher)
    const r = await api.points('s1', [], 'key-12345678')
    expect(r.body.ok).toBe(true)
    expect(seen.map((s) => s.url)).toEqual([
      'https://example.test/api/walker/shifts/s1/points',
      'https://example.test/api/walker/session/refresh',
      'https://example.test/api/walker/shifts/s1/points',
    ])
    expect(seen[0]!.auth).toBe('Bearer old')
    expect(seen[1]!.auth).toBeNull()
    expect(seen[2]).toEqual({ url: expect.any(String), auth: 'Bearer new', key: 'key-12345678' })
    expect((await tokens.get())!.accessToken).toBe('new')
  })

  it('signs out when the refresh fails', async () => {
    const fetcher = (async () => Response.json({ ok: false, code: 'UNAUTHENTICATED', message: 'no' }, { status: 401 })) as unknown as typeof fetch
    const tokens = memoryTokenStore({ accessToken: 'a', refreshToken: 'b', expiresAt: 0 })
    const api = new HttpApi('https://example.test', tokens, fetcher)
    let out = false
    api.onSignedOut = () => void (out = true)
    const r = await api.me()
    expect(r.status).toBe(401)
    expect(out).toBe(true)
    expect(await tokens.get()).toBeNull()
  })

  it('answers status 0 with no network, which the queue retries', async () => {
    const api = new HttpApi('https://example.test', memoryTokenStore(), (async () => {
      throw new TypeError('offline')
    }) as unknown as typeof fetch)
    expect((await api.today()).status).toBe(0)
  })

  it('passes the next best walks on a lost claim (P-30)', async () => {
    const fetcher = (async () => Response.json({ ok: false, code: 'ALREADY_CLAIMED', message: 'Taken', data: { nextBest: [{ id: 'x' }] } }, { status: 409 })) as unknown as typeof fetch
    const r = await new HttpApi('https://example.test', memoryTokenStore(), fetcher).claim('s')
    expect(r.lost?.nextBest.map((x) => x.id)).toEqual(['x'])
  })
})

describe('demo mode (W-17)', () => {
  it('runs a whole walk on sample data, with Simulate arrival', async () => {
    let now = new Date('2026-11-28T15:00:00Z')
    const api = new DemoApi(() => now)
    const today = await api.today()
    expect(today.body.ok && today.body.data.next?.id).toBe('demo-mine-1')
    const id = 'demo-mine-1'
    expect((await api.simulateArrival(id)).body.ok).toBe(true)
    expect((await api.start(id)).body.ok).toBe(false)
    await api.chooseRoute(id, { own: true })
    expect((await api.start(id)).body.ok).toBe(true)
    const p = await api.uploadPhoto(id)
    expect((await api.halfway(id, { photoPath: p.body.ok ? p.body.data.path : '', note: '' })).status).toBe(422)
    expect((await api.halfway(id, { photoPath: p.body.ok ? p.body.data.path : '', note: 'Fine' })).body.ok).toBe(true)
    await api.returned(id)
    now = new Date(now.getTime() + 31 * 60_000)
    const d = await api.shift(id)
    const dogId = d.body.ok && d.body.data.kind === 'mine' ? d.body.data.dogs[0]!.id : ''
    expect((await api.dropoff(id, { photoPath: 'x', note: 'Done', ratings: [] })).status).toBe(422)
    const done = await api.dropoff(id, { photoPath: 'x', note: 'Done', ratings: [{ dogId, stars: 5, tags: [], note: 'Good' }] })
    expect(done.body.ok).toBe(true)
    const e = await api.earnings()
    expect(e.body.ok && e.body.data.grossCents).toBe(1167)
  })

  it('claims from the sample board and loses a second claim to "another walker"', async () => {
    const api = new DemoApi()
    const b = await api.board({ sort: 'pay' })
    const first = b.body.ok ? b.body.data[0]! : null
    expect((await api.claim(first!.id)).body.ok).toBe(true)
    const again = await api.claim(first!.id)
    expect(again.body.ok).toBe(false)
    expect(again.lost?.nextBest.length).toBeGreaterThan(0)
  })

  it('waits fifteen minutes before an owner no-show', async () => {
    let now = new Date('2026-11-28T15:00:00Z')
    const api = new DemoApi(() => now)
    await api.arrive('demo-mine-1', { manual: true })
    expect((await api.ownerNoShow('demo-mine-1')).body.ok).toBe(false)
    now = new Date(now.getTime() + 15 * 60_000)
    expect((await api.ownerNoShow('demo-mine-1')).body).toEqual({ ok: true, data: { bonusCents: 500, feePct: 100 } })
  })
})

describe('offers (P-23)', () => {
  it('demo mode lists an offer, and accepting puts the walk in upcoming', async () => {
    const api = new DemoApi()
    const list = await api.offers()
    expect(list.body.ok && list.body.data.length).toBe(1)
    if (!list.body.ok) return
    const o = list.body.data[0]!
    expect((await api.respondOffer(o.offerId, 'accept', 'key-12345678')).body.ok).toBe(true)
    const up = await api.myShifts('upcoming')
    expect(up.body.ok && up.body.data.some((s) => s.id === o.shift.id)).toBe(true)
    const after = await api.offers()
    expect(after.body.ok && after.body.data.length).toBe(0)
  })
})
