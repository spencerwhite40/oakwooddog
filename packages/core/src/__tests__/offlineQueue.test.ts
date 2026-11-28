import { describe, expect, it } from 'vitest'
import {
  backoffMs,
  drainQueue,
  dropLocationFor,
  emptyQueue,
  enqueue,
  laneFor,
  MAX_BACKOFF_MS,
  outcomeFromResponse,
  pendingFor,
  readyItems,
  retryNow,
  type Queue,
  type QueueItem,
  type SendOutcome,
} from '../offlineQueue'

const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 15, 0, s))
const add = (q: Queue, key: string, kind: QueueItem['kind'], shiftId: string | null = 'S1', now = t(0)) => enqueue(q, { key, kind, shiftId, payload: { key } }, now)

/** A fake server that applies each key once, the way the API's idempotency table does. */
function fakeServer() {
  const applied: string[] = []
  const answers = new Map<string, SendOutcome>()
  let online = false
  return {
    applied,
    setOnline: (v: boolean) => void (online = v),
    send: async (i: QueueItem): Promise<SendOutcome> => {
      if (!online) throw new Error('Network request failed')
      const prior = answers.get(i.key)
      if (prior) return prior
      applied.push(i.key)
      const out: SendOutcome = { status: 'done' }
      answers.set(i.key, out)
      return out
    },
  }
}

describe('offline queue (WP-4.9)', () => {
  it('an airplane-mode walk arrives once and in order when the connection returns', async () => {
    let q = emptyQueue
    const keys = ['arrive', 'start', 'p1', 'p2', 'photo', 'halfway', 'p3', 'return', 'photo2', 'dropoff']
    const kinds: QueueItem['kind'][] = ['arrive', 'start', 'points', 'points', 'photo', 'halfway', 'points', 'return', 'photo', 'dropoff']
    keys.forEach((k, i) => (q = add(q, k, kinds[i]!, 'S1', t(i))))
    q = add(q, 'arrive', 'arrive') // queued twice: ignored
    expect(q.items).toHaveLength(10)

    const server = fakeServer()
    // Offline for the whole walk: every try fails and nothing is applied.
    let r = await drainQueue(q, server.send, t(20))
    expect(r.sent).toEqual([])
    expect(r.waiting).toBe(10)
    expect(r.queue.items[0]).toMatchObject({ attempts: 1, lastError: 'Network request failed' })
    // Only the head of the lane was tried; the rest waited behind it.
    expect(r.queue.items.slice(1).every((i) => i.attempts === 0)).toBe(true)
    r = await drainQueue(r.queue, server.send, t(21)) // backoff not over yet
    expect(r.queue.items[0]!.attempts).toBe(1)

    server.setOnline(true)
    r = await drainQueue(retryNow(r.queue, t(30)), server.send, t(30))
    expect(r.sent).toEqual(keys)
    expect(server.applied).toEqual(keys)
    expect(r.queue.items).toEqual([])
  })

  it('a retry after a lost answer is applied once', async () => {
    const server = fakeServer()
    server.setOnline(true)
    let q = add(emptyQueue, 'k1', 'arrive')
    let lost = true
    const flaky = async (i: QueueItem) => {
      const out = await server.send(i)
      if (lost) {
        lost = false
        throw new Error('timeout') // applied on the server, answer lost on the way back
      }
      return out
    }
    let r = await drainQueue(q, flaky, t(0))
    expect(r.queue.items).toHaveLength(1)
    r = await drainQueue(r.queue, flaky, t(10))
    expect(r.sent).toEqual(['k1'])
    expect(server.applied).toEqual(['k1'])
    q = r.queue
    expect(q.items).toEqual([])
  })

  it('a stuck lane does not hold up a problem report or another walk', async () => {
    let q = add(emptyQueue, 'a', 'points', 'S1')
    q = add(q, 'b', 'halfway', 'S1')
    q = add(q, 'inc', 'incident', 'S1')
    q = add(q, 'c', 'arrive', 'S2')
    expect(laneFor('incident', 'S1')).toBe('incident')
    expect(laneFor('route', null)).toBe('account')
    const tried: string[] = []
    const r = await drainQueue(q, async (i) => {
      tried.push(i.key)
      return i.key === 'a' ? { status: 'retry', error: 'server answered 503' } : { status: 'done' }
    }, t(0))
    expect(tried).toEqual(['a', 'inc', 'c'])
    expect(r.queue.items.map((i) => i.key)).toEqual(['a', 'b'])
    expect(pendingFor(r.queue, 'S1')).toBe(2)
    expect(readyItems(r.queue, t(1))).toEqual([]) // a waits out its backoff, b waits behind a
    expect(readyItems(r.queue, t(3)).map((i) => i.key)).toEqual(['a'])
  })

  it('a refusal removes the item and is reported', async () => {
    const q = add(add(emptyQueue, 'a', 'arrive'), 'b', 'start')
    const r = await drainQueue(q, async (i) => (i.key === 'a' ? { status: 'rejected', code: 'TOO_FAR_FROM_HOME', message: 'You are not at the home yet' } : { status: 'done' }), t(0))
    expect(r.rejected).toEqual([{ key: 'a', kind: 'arrive', shiftId: 'S1', code: 'TOO_FAR_FROM_HOME', message: 'You are not at the home yet' }])
    expect(r.sent).toEqual(['b'])
  })

  it('backs off 2, 4, 8 seconds up to five minutes', () => {
    expect([0, 1, 2, 3].map(backoffMs)).toEqual([0, 2000, 4000, 8000])
    expect(backoffMs(30)).toBe(MAX_BACKOFF_MS)
  })

  it('limits a drain and clears a finished walk of location batches', async () => {
    let q = emptyQueue
    for (let i = 0; i < 5; i++) q = add(q, `p${i}`, 'points')
    q = add(q, 'drop', 'dropoff')
    const r = await drainQueue(q, async () => ({ status: 'done' }), t(0), { maxItems: 2 })
    expect(r.sent).toEqual(['p0', 'p1'])
    expect(dropLocationFor(r.queue, 'S1').items.map((i) => i.key)).toEqual(['drop'])
  })

  it('reads the API answer', () => {
    expect(outcomeFromResponse(200, { ok: true, data: { x: 1 } })).toEqual({ status: 'done', data: { x: 1 } })
    expect(outcomeFromResponse(200, { ok: false, code: 'X', message: 'm' })).toEqual({ status: 'rejected', code: 'X', message: 'm' })
    expect(outcomeFromResponse(409, { ok: false, code: 'ILLEGAL_TRANSITION', message: 'no' })).toMatchObject({ status: 'rejected', code: 'ILLEGAL_TRANSITION' })
    expect(outcomeFromResponse(422, null)).toMatchObject({ status: 'rejected', code: 'INVALID_INPUT' })
    expect(outcomeFromResponse(503, {})).toMatchObject({ status: 'retry' })
    expect(outcomeFromResponse(401, { message: 'Sign in again' })).toEqual({ status: 'retry', error: 'Sign in again' })
    expect(outcomeFromResponse(0, undefined)).toMatchObject({ status: 'retry' })
  })
})
