/**
 * WP-4.9 offline queue: walk actions, location batches, photos and reports wait here until the server
 * takes them. Pure: the app persists the queue (SQLite) and injects the sender.
 *
 * - Every item carries an idempotency key, made once when it is queued. The server stores the answer for
 *   each key, so a retry after a lost response returns the first answer and never applies twice.
 * - Items run in the order they were queued. An item that has to wait blocks the later items in its lane
 *   (a lane is one shift, so a drop-off never overtakes the halfway update), while other lanes go on.
 * - A network failure or a server error is retried with backoff. A clear refusal from the server (a rule
 *   said no) removes the item and is reported, since sending it again would get the same answer.
 */

export const queueKinds = ['arrive', 'start', 'points', 'photo', 'halfway', 'return', 'dropoff', 'owner_no_show', 'incident', 'route'] as const
export type QueueKind = (typeof queueKinds)[number]

export type QueueItem<P = unknown> = {
  key: string
  seq: number
  kind: QueueKind
  lane: string
  shiftId: string | null
  payload: P
  createdAt: string
  attempts: number
  nextAttemptAt: string
  lastError: string | null
}

export type Queue = { items: QueueItem[]; nextSeq: number }

export const emptyQueue: Queue = { items: [], nextSeq: 1 }

export const MAX_BACKOFF_MS = 5 * 60_000
const BASE_BACKOFF_MS = 2_000

/** 2 s, 4 s, 8 s ... up to 5 minutes. */
export function backoffMs(attempts: number): number {
  if (attempts <= 0) return 0
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempts - 1))
}

export function laneFor(kind: QueueKind, shiftId: string | null): string {
  // A problem report never waits behind a stuck location batch.
  if (kind === 'incident') return 'incident'
  return shiftId ?? 'account'
}

/** Add an item. A key already in the queue is ignored, so queuing twice is harmless. */
export function enqueue<P>(q: Queue, item: { key: string; kind: QueueKind; shiftId: string | null; payload: P }, now: Date): Queue {
  if (q.items.some((i) => i.key === item.key)) return q
  const it: QueueItem<P> = {
    key: item.key,
    seq: q.nextSeq,
    kind: item.kind,
    lane: laneFor(item.kind, item.shiftId),
    shiftId: item.shiftId,
    payload: item.payload,
    createdAt: now.toISOString(),
    attempts: 0,
    nextAttemptAt: now.toISOString(),
    lastError: null,
  }
  return { items: [...q.items, it as QueueItem], nextSeq: q.nextSeq + 1 }
}

/** Items that may be sent now, oldest first: due, and nothing earlier in the same lane still waiting. */
export function readyItems(q: Queue, now: Date): QueueItem[] {
  const blocked = new Set<string>()
  const out: QueueItem[] = []
  for (const it of [...q.items].sort((a, b) => a.seq - b.seq)) {
    if (blocked.has(it.lane)) continue
    blocked.add(it.lane)
    if (Date.parse(it.nextAttemptAt) <= now.getTime()) out.push(it)
  }
  return out
}

export type SendOutcome = { status: 'done'; data?: unknown } | { status: 'retry'; error: string } | { status: 'rejected'; code: string; message: string }
export type Sender = (item: QueueItem) => Promise<SendOutcome>

export type DrainReport = {
  queue: Queue
  sent: string[]
  rejected: { key: string; kind: QueueKind; shiftId: string | null; code: string; message: string }[]
  waiting: number
}

/**
 * Send what is ready, in order, one at a time. Stops a lane at its first failure and moves on to the
 * other lanes. A sender that throws counts as a network failure.
 */
export async function drainQueue(q: Queue, send: Sender, now: Date, opts: { maxItems?: number } = {}): Promise<DrainReport> {
  let queue = q
  const sent: string[] = []
  const rejected: DrainReport['rejected'] = []
  const stopped = new Set<string>()
  const max = opts.maxItems ?? 100
  let handled = 0
  for (;;) {
    const next = readyItems(queue, now).find((i) => !stopped.has(i.lane))
    if (!next || handled >= max) break
    handled++
    let out: SendOutcome
    try {
      out = await send(next)
    } catch (e) {
      out = { status: 'retry', error: (e as Error).message || 'network error' }
    }
    if (out.status === 'done') {
      queue = remove(queue, next.key)
      sent.push(next.key)
    } else if (out.status === 'rejected') {
      queue = remove(queue, next.key)
      rejected.push({ key: next.key, kind: next.kind, shiftId: next.shiftId, code: out.code, message: out.message })
    } else {
      queue = markFailed(queue, next.key, out.error, now)
      stopped.add(next.lane)
    }
  }
  return { queue, sent, rejected, waiting: queue.items.length }
}

export function remove(q: Queue, key: string): Queue {
  return { ...q, items: q.items.filter((i) => i.key !== key) }
}

export function markFailed(q: Queue, key: string, error: string, now: Date): Queue {
  return {
    ...q,
    items: q.items.map((i) => {
      if (i.key !== key) return i
      const attempts = i.attempts + 1
      return { ...i, attempts, lastError: error.slice(0, 200), nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)).toISOString() }
    }),
  }
}

/** Retry everything now, for example when the connection comes back. */
export function retryNow(q: Queue, now: Date): Queue {
  return { ...q, items: q.items.map((i) => ({ ...i, nextAttemptAt: now.toISOString() })) }
}

/** Drop a finished walk's leftover items (only location batches; anything else still has to arrive). */
export function dropLocationFor(q: Queue, shiftId: string): Queue {
  return { ...q, items: q.items.filter((i) => !(i.shiftId === shiftId && i.kind === 'points')) }
}

export function pendingFor(q: Queue, shiftId: string): number {
  return q.items.filter((i) => i.shiftId === shiftId).length
}

/** Classify an HTTP answer from the walker API for the queue. */
export function outcomeFromResponse(status: number, body: unknown): SendOutcome {
  const b = (body ?? {}) as { ok?: boolean; code?: string; message?: string; data?: unknown }
  if (status >= 200 && status < 300 && b.ok !== false) return { status: 'done', data: b.data }
  if (status === 401 || status === 408 || status === 429 || status >= 500 || status === 0) {
    return { status: 'retry', error: b.message ?? `server answered ${status}` }
  }
  return { status: 'rejected', code: b.code ?? 'INVALID_INPUT', message: b.message ?? 'The server refused this step' }
}
