import { describe, expect, it } from 'vitest'
import { emptyQueue } from '@opc/core'
import { HttpApi, memoryTokenStore } from './api'
import { memoryQueueStore, newKey, QueueRunner } from './queue'

// WP-4.9 on the phone: steps taken in airplane mode wait, go out in order once the connection is back,
// and a retry after a lost answer is applied once.

const SHIFT = '11111111-1111-4111-8111-111111111111'

/** A fake web server: answers like /api/walker and remembers each idempotency key's answer. */
function fakeServer() {
  const applied: string[] = []
  const answers = new Map<string, { status: number; body: unknown }>()
  const photos = new Map<string, string>()
  let online = false
  let loseNextAnswer = false
  const auth: string[] = []
  const fetcher = (async (url: string | URL, init?: RequestInit) => {
    if (!online) throw new TypeError('Network request failed')
    const h = new Headers(init?.headers)
    auth.push(h.get('authorization') ?? '')
    const path = String(url).replace(/^.*\/api\/walker/, '')
    const key = h.get('idempotency-key')!
    let out = key ? answers.get(key) : undefined
    if (!out) {
      const step = path.split('/').pop()!
      if (step === 'photos') {
        const p = photos.get(key) ?? `${SHIFT}/${photos.size + 1}.jpg`
        photos.set(key, p)
        out = { status: 201, body: { ok: true, data: { path: p } } }
      } else if (step === 'halfway' && !String(JSON.parse(String(init?.body)).photoPath).startsWith(SHIFT)) {
        out = { status: 409, body: { ok: false, code: 'INVALID_INPUT', message: 'Photo must belong to this walk' } }
      } else {
        applied.push(step)
        out = { status: 200, body: { ok: true, data: {} } }
      }
      if (key) answers.set(key, out)
    }
    if (loseNextAnswer) {
      loseNextAnswer = false
      throw new TypeError('Network request failed')
    }
    return Response.json(out.body, { status: out.status })
  }) as typeof fetch
  return {
    fetcher,
    applied,
    photos,
    auth,
    setOnline: (v: boolean) => void (online = v),
    loseNextAnswer: () => void (loseNextAnswer = true),
  }
}

function setup() {
  const srv = fakeServer()
  let t = new Date('2026-11-28T15:00:00Z')
  const clock = () => t
  const api = new HttpApi('https://example.test', memoryTokenStore({ accessToken: 'tok', refreshToken: 'ref', expiresAt: 0 }), srv.fetcher, async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }))
  const store = memoryQueueStore()
  const runner = new QueueRunner(api, store, clock)
  return { srv, runner, store, tick: (ms: number) => void (t = new Date(t.getTime() + ms)) }
}

describe('offline queue on the phone', () => {
  it('keeps steps taken in airplane mode and sends them once, in order, on reconnect', async () => {
    const { srv, runner, store } = setup()
    await runner.add('arrive', SHIFT, { manual: false, lat: 39.7, lng: -84.1 })
    await runner.add('route', SHIFT, { own: true })
    await runner.add('start', SHIFT, { manual: false })
    await runner.add('points', SHIFT, { points: [{ lat: 39.7, lng: -84.1, accuracy_m: 5, recorded_at: '2026-11-28T15:01:00Z' }] })
    await runner.add('halfway', SHIFT, { photo: { uri: 'file:///halfway.jpg' }, photoKey: newKey(), note: 'All good.' })
    await runner.flush()
    expect(srv.applied).toEqual([])
    expect((await store.load()).items.map((i) => i.kind)).toEqual(['arrive', 'route', 'start', 'points', 'halfway'])

    srv.setOnline(true)
    const r = await runner.reconnected()
    expect(r.sent).toHaveLength(5)
    expect(srv.applied).toEqual(['arrive', 'route-choice', 'start', 'points', 'halfway'])
    expect(srv.photos.size).toBe(1)
    expect((await store.load()).items).toEqual([])
    // Nothing left to send: a second reconnect applies nothing twice.
    await runner.reconnected()
    expect(srv.applied).toHaveLength(5)
    expect(srv.auth.every((a) => a === 'Bearer tok')).toBe(true)
  })

  it('retries a step whose answer was lost; the server applies it once', async () => {
    const { srv, runner, tick } = setup()
    srv.setOnline(true)
    srv.loseNextAnswer()
    await runner.add('return', SHIFT, {})
    await runner.flush()
    expect(srv.applied).toEqual(['return'])
    expect(runner.queue.items).toHaveLength(1)
    expect(runner.queue.items[0]!.attempts).toBe(1)
    tick(2_000)
    await runner.flush()
    expect(srv.applied).toEqual(['return'])
    expect(runner.queue.items).toHaveLength(0)
  })

  it('re-sends the same photo path when the upload answer is lost', async () => {
    const { srv, runner, tick } = setup()
    srv.setOnline(true)
    srv.loseNextAnswer()
    await runner.add('dropoff', SHIFT, { photo: { uri: 'file:///drop.jpg' }, photoKey: 'photo-key-123', note: 'Home.', ratings: [] })
    await runner.flush()
    tick(5_000)
    await runner.flush()
    expect(srv.photos.size).toBe(1)
    expect(srv.applied).toEqual(['dropoff'])
  })

  it('drops a step the server refused and reports it, without blocking the next one', async () => {
    const { srv, runner } = setup()
    srv.setOnline(true)
    const api = (runner as unknown as { api: HttpApi }).api
    const orig = api.halfway
    api.halfway = (id, b, k) => orig(id, { ...b, photoPath: 'elsewhere/1.jpg' }, k)
    await runner.add('halfway', SHIFT, { photo: { uri: 'file:///x.jpg' }, photoKey: newKey(), note: 'Hi' })
    const r = await runner.flush()
    expect(r.rejected.map((x) => x.code)).toEqual(['INVALID_INPUT'])
    expect(runner.queue.items).toEqual([])
  })

  it('makes keys the server accepts', () => {
    const k = newKey()
    expect(k).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
    expect(newKey()).not.toBe(k)
    expect(emptyQueue.items).toEqual([])
  })
})
