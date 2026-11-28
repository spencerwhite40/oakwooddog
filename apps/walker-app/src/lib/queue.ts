import { drainQueue, emptyQueue, enqueue, outcomeFromResponse, retryNow, type DrainReport, type PointOut, type Queue, type QueueItem, type QueueKind, type SendOutcome } from '@opc/core'
import type { IncidentBody, PhotoSource, Res, WalkerApi } from './api'

/**
 * WP-4.9 on the phone: every walk step goes through this queue, online or not. The queue itself (order,
 * lanes, backoff, what counts as a refusal) is the pure code in packages/core; this file maps each kind
 * to its API call and keeps the queue in a store that survives the app being closed (SQLite on the phone,
 * memory in tests and demo mode).
 *
 * A halfway update or a drop-off is one item that uploads its photo and then sends the step. Both
 * requests carry their own key, so if the phone loses the answer half way, the retry finds the photo
 * already stored at the same path and the step already applied.
 */

export type Payloads = {
  arrive: { manual: boolean; lat: number | null; lng: number | null }
  start: { manual: boolean }
  points: { points: PointOut[] }
  route: { routeOptionId: string } | { own: true }
  halfway: { photo: PhotoSource; photoKey: string; note: string }
  return: Record<string, never>
  dropoff: { photo: PhotoSource; photoKey: string; note: string; ratings: { dogId: string; stars: number; tags: string[]; note: string }[] }
  incident: Omit<IncidentBody, 'photoPaths'> & { photos: { photo: PhotoSource; key: string }[] }
  owner_no_show: Record<string, never>
  photo: { photo: PhotoSource }
}

export interface QueueStore {
  load(): Promise<Queue>
  save(q: Queue): Promise<void>
}

export function memoryQueueStore(initial: Queue = emptyQueue): QueueStore {
  let q = initial
  return { load: async () => q, save: async (n) => void (q = n) }
}

/** A request key: made once when the step is queued. Not a secret, only unique. */
export function newKey(rand: () => number = Math.random, now: () => number = Date.now): string {
  let s = now().toString(36)
  while (s.length < 26) s += Math.floor(rand() * 36).toString(36)
  return s
}

const done = (r: Res<unknown>): SendOutcome => outcomeFromResponse(r.status, r.body)

/** One queued item to one or two API calls. */
export function senderFor(api: WalkerApi) {
  return async (item: QueueItem): Promise<SendOutcome> => {
    const id = item.shiftId ?? ''
    const k = item.key
    switch (item.kind) {
      case 'arrive':
        return done(await api.arrive(id, item.payload as Payloads['arrive'], k))
      case 'start':
        return done(await api.start(id, item.payload as Payloads['start'], k))
      case 'points':
        return done(await api.points(id, (item.payload as Payloads['points']).points, k))
      case 'route':
        return done(await api.chooseRoute(id, item.payload as Payloads['route'], k))
      case 'return':
        return done(await api.returned(id, k))
      case 'halfway': {
        const p = item.payload as Payloads['halfway']
        const up = await api.uploadPhoto(id, p.photo, p.photoKey)
        if (!up.body.ok) return done(up)
        return done(await api.halfway(id, { photoPath: up.body.data.path, note: p.note }, k))
      }
      case 'dropoff': {
        const p = item.payload as Payloads['dropoff']
        const up = await api.uploadPhoto(id, p.photo, p.photoKey)
        if (!up.body.ok) return done(up)
        return done(await api.dropoff(id, { photoPath: up.body.data.path, note: p.note, ratings: p.ratings }, k))
      }
      case 'incident': {
        const p = item.payload as Payloads['incident']
        const paths: string[] = []
        for (const ph of p.shiftId ? p.photos : []) {
          const up = await api.uploadPhoto(p.shiftId!, ph.photo, ph.key)
          if (!up.body.ok) return done(up)
          paths.push(up.body.data.path)
        }
        return done(await api.incident({ shiftId: p.shiftId, type: p.type, severity: p.severity, note: p.note, photoPaths: paths }, k))
      }
      case 'owner_no_show':
        return done(await api.ownerNoShow(id))
      case 'photo': {
        const p = item.payload as Payloads['photo']
        return done(await api.uploadPhoto(id, p.photo, k))
      }
    }
  }
}

export type QueueListener = (q: Queue, last: DrainReport | null) => void

export class QueueRunner {
  private q: Queue = emptyQueue
  private loaded = false
  private running: Promise<DrainReport> | null = null
  private listeners = new Set<QueueListener>()
  private last: DrainReport | null = null
  private addedDuringFlush = false

  constructor(
    private api: WalkerApi,
    private store: QueueStore,
    private clock: () => Date = () => new Date(),
    private makeKey: () => string = () => newKey(),
  ) {}

  async load() {
    if (!this.loaded) {
      this.q = await this.store.load()
      this.loaded = true
    }
    return this.q
  }

  subscribe(fn: QueueListener) {
    this.listeners.add(fn)
    fn(this.q, this.last)
    return () => void this.listeners.delete(fn)
  }

  private emit() {
    for (const l of this.listeners) l(this.q, this.last)
  }

  /** Queue a step and try to send it straight away. Answers the key. */
  async add<K extends QueueKind>(kind: K, shiftId: string | null, payload: Payloads[K]): Promise<string> {
    await this.load()
    const key = this.makeKey()
    this.q = enqueue(this.q, { key, kind, shiftId, payload }, this.clock())
    if (this.running) this.addedDuringFlush = true
    await this.store.save(this.q)
    this.emit()
    void this.flush()
    return key
  }

  /** Send what is ready. Only one flush runs at a time; a call during a flush waits for it. */
  async flush(): Promise<DrainReport> {
    if (this.running) return this.running
    this.running = (async () => {
      await this.load()
      const snapshot = new Set(this.q.items.map((i) => i.key))
      const r = await drainQueue(this.q, senderFor(this.api), this.clock())
      // Items queued while this flush was sending are kept for the next one.
      const fresh = this.q.items.filter((i) => !snapshot.has(i.key))
      this.q = { nextSeq: Math.max(this.q.nextSeq, r.queue.nextSeq), items: [...r.queue.items, ...fresh].sort((a, b) => a.seq - b.seq) }
      await this.store.save(this.q)
      this.last = r
      this.emit()
      return r
    })()
    let r: DrainReport
    try {
      r = await this.running
    } finally {
      this.running = null
    }
    // A step queued during the flush goes out now rather than at the next reconnect.
    if (this.addedDuringFlush) {
      this.addedDuringFlush = false
      void this.flush()
    }
    return r
  }

  /** The connection is back: retry everything now. */
  async reconnected() {
    await this.load()
    this.q = retryNow(this.q, this.clock())
    await this.store.save(this.q)
    return this.flush()
  }

  get queue() {
    return this.q
  }
}
