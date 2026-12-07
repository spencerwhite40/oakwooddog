'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Banner, Button, Card, buttonClasses, Chip, RatingStars, TextArea, useToast } from '@opc/ui'
import { DOG_RATING_TAGS, IDEMPOTENCY_HEADER } from '@opc/core'

/**
 * The live walk on the walker website: the same steps and the same JSON routes as the phone app (arrive,
 * start, halfway photo and note, back at the door, drop-off with a photo, a note and a rating for each
 * dog). The route is signed in with the session cookie. While the walk is under way and this screen is
 * open, the browser's location goes to the server every 20 seconds and the screen is kept awake.
 */

type Step = 'claimed' | 'arrived' | 'walking' | 'dropping_off'
type Dog = { id: string; name: string }
type Result<T> = { ok: true; data: T } | { ok: false; code: string; message: string }
type Point = { lat: number; lng: number; accuracy_m: number; speed_mps: number | null; recorded_at: string }

const ACCESS_LABELS: Record<string, string> = {
  keyLocation: 'Key location',
  lockboxCode: 'Lockbox code',
  smartLock: 'Smart lock',
  garageCode: 'Garage code',
  doorCode: 'Door code',
  alarmInfo: 'Alarm',
  entryInstructions: 'How to get in',
}

const key = () => crypto.randomUUID()

async function post<T>(shiftId: string, path: string, body: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(`/api/walker/shifts/${shiftId}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [IDEMPOTENCY_HEADER]: key() },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    })
    return (await res.json()) as Result<T>
  } catch {
    return { ok: false, code: 'OFFLINE', message: 'No connection. Check your signal and try again.' }
  }
}

/** Shrink a phone photo to 1600 px on the long side and send it as a JPEG. Answers the stored path. */
async function uploadPhoto(shiftId: string, file: File): Promise<Result<{ path: string }>> {
  let blob: Blob = file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('encode'))), 'image/jpeg', 0.85))
  } catch {
    // Fall back to the original file; the server accepts JPEG and PNG.
  }
  try {
    const res = await fetch(`/api/walker/shifts/${shiftId}/photos`, {
      method: 'POST',
      headers: { 'content-type': blob.type || 'image/jpeg', [IDEMPOTENCY_HEADER]: key() },
      body: blob,
      credentials: 'same-origin',
    })
    return (await res.json()) as Result<{ path: string }>
  } catch {
    return { ok: false, code: 'OFFLINE', message: 'The photo did not upload. Check your signal and try again.' }
  }
}

function here(): Promise<GeolocationPosition | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null)
  return new Promise((done) => navigator.geolocation.getCurrentPosition(done, () => done(null), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 }))
}

function clockOf(iso: string | null) {
  return iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
}

/** Track the walk while this screen is open: a GPS watch, a batch every 20 seconds, the screen kept on. */
function useTracking(shiftId: string, on: boolean) {
  const buf = useRef<Point[]>([])
  const flushNow = useCallback(async () => {
    if (!buf.current.length) return
    const points = buf.current.splice(0, 500)
    const r = await post(shiftId, 'points', { points })
    if (!r.ok && r.code === 'OFFLINE') buf.current.unshift(...points)
  }, [shiftId])
  const [fixes, setFixes] = useState(0)
  const [denied, setDenied] = useState(false)
  useEffect(() => {
    if (!on || !('geolocation' in navigator)) return
    const watch = navigator.geolocation.watchPosition(
      (p) => {
        buf.current.push({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracy_m: Math.min(p.coords.accuracy ?? 50, 10_000),
          speed_mps: p.coords.speed != null && p.coords.speed >= 0 ? Math.min(p.coords.speed, 100) : null,
          recorded_at: new Date(p.timestamp).toISOString(),
        })
        setFixes((n) => n + 1)
        setDenied(false)
      },
      (e) => setDenied(e.code === e.PERMISSION_DENIED),
      { enableHighAccuracy: true, maximumAge: 5_000 },
    )
    const flush = () => void flushNow()
    const timer = setInterval(flush, 20_000)
    let lock: { release: () => Promise<void> } | null = null
    const wake = () => {
      const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
      if (wl && document.visibilityState === 'visible') wl.request('screen').then((l) => (lock = l)).catch(() => {})
    }
    wake()
    document.addEventListener('visibilitychange', wake)
    return () => {
      navigator.geolocation.clearWatch(watch)
      clearInterval(timer)
      flush()
      document.removeEventListener('visibilitychange', wake)
      void lock?.release().catch(() => {})
    }
  }, [flushNow, on])
  return { fixes, denied, flush: flushNow }
}

function PhotoField({ shiftId, label, path, onPath }: { shiftId: string; label: string; path: string | null; onPath: (p: string | null) => void }) {
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-col gap-sm">
      <span className="text-body font-bold">{label}</span>
      {preview ? <img src={preview} alt="" className="aspect-[4/3] w-full rounded-card object-cover" /> : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label={label}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          setBusy(true)
          setError(null)
          setPreview(URL.createObjectURL(f))
          const r = await uploadPhoto(shiftId, f)
          setBusy(false)
          if (r.ok) onPath(r.data.path)
          else {
            onPath(null)
            setError(r.message)
          }
        }}
      />
      <Button type="button" variant="secondary" loading={busy} onClick={() => input.current?.click()}>
        {path ? 'Retake the photo' : 'Take a photo'}
      </Button>
      {error ? <p className="text-small text-danger">{error}</p> : null}
    </div>
  )
}

export function WalkRunner({
  shiftId,
  state,
  dogs,
  arrivedAt,
  halfwayDueAt,
  halfwayDoneAt,
  routeChosen,
  directionsUrl,
}: {
  shiftId: string
  state: Step
  dogs: Dog[]
  arrivedAt: string | null
  halfwayDueAt: string | null
  halfwayDoneAt: string | null
  routeChosen: boolean
  directionsUrl: string
}) {
  const router = useRouter()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [farAway, setFarAway] = useState(false)
  const [access, setAccess] = useState<{ method: string; values: Record<string, string | null> } | null>(null)
  const [photo, setPhoto] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [ratings, setRatings] = useState<Record<string, { stars: number; tags: string[]; note: string }>>(() =>
    Object.fromEntries(dogs.map((d) => [d.id, { stars: 0, tags: [], note: '' }])),
  )
  const tracking = useTracking(shiftId, state === 'arrived' || state === 'walking' || state === 'dropping_off')

  const run = useCallback(
    async <T,>(fn: () => Promise<Result<T>>, done: string) => {
      setBusy(true)
      setError(null)
      const r = await fn()
      setBusy(false)
      if (!r.ok) {
        setError(r.message)
        return r
      }
      setPhoto(null)
      setNote('')
      toast.show(done, 'success')
      router.refresh()
      return r
    },
    [router, toast],
  )

  const arrive = async (manual: boolean) => {
    setFarAway(false)
    const pos = manual ? null : await here()
    const r = await run(
      () => post(shiftId, 'arrive', { manual, lat: pos?.coords.latitude ?? null, lng: pos?.coords.longitude ?? null }),
      'Arrival marked. The owner can see you are there.',
    )
    if (!r.ok && r.code === 'TOO_FAR_FROM_HOME') {
      setFarAway(true)
      setError(pos ? 'Your location is not at the home yet. If you are at the door, mark it anyway.' : 'We could not read your location. If you are at the door, mark it anyway.')
    }
  }

  const start = () =>
    run(async () => {
      if (!routeChosen) {
        const r = await post(shiftId, 'route-choice', { own: true })
        if (!r.ok) return r
      }
      return post(shiftId, 'start', { manual: false })
    }, 'Walk started. Keep this screen open to record the route.')

  const showAccess = async () => {
    setBusy(true)
    const r = await post<{ method: string; values: Record<string, string | null> }>(shiftId, 'access', {})
    setBusy(false)
    if (r.ok) setAccess(r.data)
    else setError(r.message)
  }

  const halfwayDue = halfwayDueAt ? new Date(halfwayDueAt) : null
  const rated = dogs.every((d) => (ratings[d.id]?.stars ?? 0) > 0 && ratings[d.id]!.note.trim())

  return (
    <Card as="section" aria-labelledby="live-h" variant="floating" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="live-h" className="text-heading">
          {state === 'claimed' ? 'Run this walk' : state === 'arrived' ? 'You are at the door' : state === 'walking' ? 'Walk under way' : 'Drop-off'}
        </h2>
        <ol aria-label="Walk steps" className="flex flex-wrap gap-xs text-small text-secondary">
          {(['claimed', 'arrived', 'walking', 'dropping_off'] as const).map((st, i) => {
            const labels = ['Arrive', 'Start', 'Halfway', 'Drop off']
            const idx = ['claimed', 'arrived', 'walking', 'dropping_off'].indexOf(state)
            const current = i === idx || (st === 'walking' && state === 'walking')
            return (
              <li key={st} aria-current={current ? 'step' : undefined} className={current ? 'font-bold text-primary' : ''}>
                {i < idx ? <span aria-label="done">✓ </span> : `${i + 1}. `}
                {labels[i]}
                {i < 3 ? <span aria-hidden="true"> ·</span> : null}
              </li>
            )
          })}
        </ol>
      </div>

      {error ? <Banner tone="error">{error}</Banner> : null}
      {tracking.denied ? (
        <Banner tone="warning" title="Location is off">
          Allow location for this site so the owner sees the route. The walk still counts without it.
        </Banner>
      ) : null}

      {state === 'claimed' ? (
        <div className="flex flex-col gap-sm">
          <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className={buttonClasses('secondary', 'md', true)}>
            Directions to the home
          </a>
          {access ? (
            <dl className="flex flex-col gap-xs">
              {Object.entries(access.values)
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-small font-bold">{ACCESS_LABELS[k] ?? k}</dt>
                    <dd className="text-body">{v}</dd>
                  </div>
                ))}
              {!Object.values(access.values).some(Boolean) ? <p className="text-body">No codes on file. The owner lets you in.</p> : null}
            </dl>
          ) : (
            <Button type="button" variant="secondary" loading={busy && !access} onClick={showAccess}>
              Show how to get in
            </Button>
          )}
          <Button type="button" variant="primary" size="lg" loading={busy} onClick={() => arrive(false)}>
            I am at the door
          </Button>
          {farAway ? (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => arrive(true)}>
              Mark arrived anyway
            </Button>
          ) : null}
        </div>
      ) : null}

      {state === 'arrived' ? (
        <div className="flex flex-col gap-sm">
          <p className="text-body">Arrived at {clockOf(arrivedAt)}. Leash up, then start the walk. The owner is told it has started.</p>
          <Button type="button" variant="primary" size="lg" loading={busy} onClick={start}>
            Start the walk
          </Button>
        </div>
      ) : null}

      {state === 'walking' && !halfwayDoneAt ? (
        <form
          className="flex flex-col gap-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (!photo || !note.trim()) return setError('Add a photo and a short note for the owner.')
            void run(() => post(shiftId, 'halfway', { photoPath: photo, note: note.trim() }), 'Halfway update sent to the owner.')
          }}
        >
          <p className="text-body">
            {halfwayDue ? `Halfway update due around ${clockOf(halfwayDueAt)}. ` : ''}
            {tracking.fixes ? 'Recording the route.' : 'Waiting for location.'}
          </p>
          <PhotoField shiftId={shiftId} label="Halfway photo" path={photo} onPath={setPhoto} />
          <TextArea id="halfway-note" label="Note for the owner" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!photo || !note.trim()}>
            Send the halfway update
          </Button>
        </form>
      ) : null}

      {state === 'walking' && halfwayDoneAt ? (
        <div className="flex flex-col gap-sm">
          <p className="text-body">Halfway update sent at {clockOf(halfwayDoneAt)}. {tracking.fixes ? 'Recording the route.' : ''}</p>
          <Button type="button" variant="primary" size="lg" loading={busy} onClick={() =>
              run(async () => {
                await tracking.flush()
                return post(shiftId, 'return', {})
              }, 'Back at the door. Wrap up below.')
            }>
            Back at the door
          </Button>
        </div>
      ) : null}

      {state === 'dropping_off' ? (
        <form
          className="flex flex-col gap-md"
          onSubmit={(e) => {
            e.preventDefault()
            if (!photo || !note.trim() || !rated) return setError('Add a photo, a note for the owner, and stars and a note for each dog.')
            void run(
              () =>
                post(shiftId, 'dropoff', {
                  photoPath: photo,
                  note: note.trim(),
                  ratings: dogs.map((d) => ({ dogId: d.id, stars: ratings[d.id]!.stars, tags: ratings[d.id]!.tags, note: ratings[d.id]!.note.trim() })),
                }),
              'Walk complete. The owner has the report.',
            )
          }}
        >
          <PhotoField shiftId={shiftId} label="Drop-off photo" path={photo} onPath={setPhoto} />
          <TextArea id="dropoff-note" label="Note for the owner" help="How the walk went: water, potty, anything to know." rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          {dogs.map((d) => {
            const r = ratings[d.id]!
            const set = (patch: Partial<typeof r>) => setRatings((all) => ({ ...all, [d.id]: { ...all[d.id]!, ...patch } }))
            return (
              <fieldset key={d.id} className="flex flex-col gap-sm rounded-card border border-default p-md">
                <legend className="px-xs text-body font-bold">{d.name}</legend>
                <RatingStars value={r.stars} onChange={(v) => set({ stars: v })} label={`How was ${d.name}?`} />
                <div className="flex flex-wrap gap-xs">
                  {DOG_RATING_TAGS.map((t) => (
                    <Chip key={t} selected={r.tags.includes(t)} onToggle={(on) => set({ tags: on ? [...r.tags, t] : r.tags.filter((x) => x !== t) })}>
                      {t[0]!.toUpperCase() + t.slice(1)}
                    </Chip>
                  ))}
                </div>
                <TextArea id={`dog-note-${d.id}`} label={`Note about ${d.name} (for the team)`} rows={2} maxLength={500} value={r.note} onChange={(e) => set({ note: e.target.value })} />
              </fieldset>
            )
          })}
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!photo || !note.trim() || !rated}>
            Finish the walk
          </Button>
        </form>
      ) : null}
    </Card>
  )
}
