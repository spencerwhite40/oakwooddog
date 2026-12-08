import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Constants from 'expo-constants'
import type { MeView, Queue } from '@opc/core'
import { HttpApi, type WalkerApi } from '@/lib/api'
import { DemoApi } from '@/lib/demoApi'
import { memoryQueueStore, QueueRunner } from '@/lib/queue'
import { onConnectivity } from '@/native/network'
import { registerForPush } from '@/native/push'
import { getSetting, secureTokenStore, setSetting, sqliteQueueStore } from '@/native/storage'
import { stopTracking } from '@/native/location'

/**
 * The signed-in walker, the API (live or demo), the offline queue and the connection, for every screen.
 * Demo mode swaps in the sample-data API and an in-memory queue, so nothing it does is stored or sent.
 */

type Status = 'loading' | 'signedOut' | 'signedIn'
type Rejected = { kind: string; message: string }

type AppState = {
  status: Status
  api: WalkerApi
  runner: QueueRunner
  me: MeView | null
  online: boolean
  queue: Queue
  rejected: Rejected[]
  dismissRejected: () => void
  refreshMe: () => Promise<void>
  signIn: (email: string, password: string) => Promise<{ ok: true } | { ok: false; message: string }>
  enterDemo: () => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<AppState | null>(null)

/** The website this build talks to (set per build in eas.json), without a trailing slash. */
export function baseUrl() {
  const fromEnv = process.env.EXPO_PUBLIC_API_BASE_URL
  const extra = Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined
  return (fromEnv || extra?.apiBaseUrl || 'http://localhost:3000').replace(/\/$/, '')
}

function build(demo: boolean) {
  const api: WalkerApi = demo ? new DemoApi() : new HttpApi(baseUrl(), secureTokenStore)
  const runner = new QueueRunner(api, demo ? memoryQueueStore() : sqliteQueueStore)
  return { api, runner }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [pair, setPair] = useState(() => build(false))
  const [me, setMe] = useState<MeView | null>(null)
  const [online, setOnline] = useState(true)
  const [queue, setQueue] = useState<Queue>(pair.runner.queue)
  const [rejected, setRejected] = useState<Rejected[]>([])
  const pushToken = useRef<string | null>(null)

  const loadMe = useCallback(async (api: WalkerApi) => {
    const r = await api.me()
    if (r.body.ok) {
      setMe(r.body.data)
      return true
    }
    // Offline at start: stay signed in with the stored token, so a walk in progress can carry on.
    return r.status === 0
  }, [])

  // First start: demo flag, then stored tokens.
  useEffect(() => {
    let live = true
    void (async () => {
      const demo = (await getSetting('demo').catch(() => null)) === '1'
      const p = demo ? build(true) : pair
      if (demo) setPair(p)
      const ok = demo || (await secureTokenStore.get()) ? await loadMe(p.api) : false
      if (live) setStatus(ok ? 'signedIn' : 'signedOut')
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The queue: show its size, surface refusals, retry on reconnect.
  useEffect(() => {
    const { runner, api } = pair
    if (api instanceof HttpApi) api.onSignedOut = () => setStatus('signedOut')
    const off = runner.subscribe((q, last) => {
      setQueue(q)
      if (last?.rejected.length) setRejected((r) => [...r, ...last.rejected.map((x) => ({ kind: x.kind, message: x.message }))])
    })
    void runner.load().then(() => runner.flush())
    const net = onConnectivity((on) => {
      setOnline(on)
      if (on) void runner.reconnected()
    })
    const timer = setInterval(() => void runner.flush(), 15_000)
    return () => {
      off()
      net()
      clearInterval(timer)
    }
  }, [pair])

  useEffect(() => {
    if (status === 'signedIn') void registerForPush(pair.api).then((t) => (pushToken.current = t))
  }, [status, pair])

  const value = useMemo<AppState>(
    () => ({
      status,
      api: pair.api,
      runner: pair.runner,
      me,
      online,
      queue,
      rejected,
      dismissRejected: () => setRejected([]),
      refreshMe: async () => void (await loadMe(pair.api)),
      signIn: async (email, password) => {
        const p = build(false)
        const r = await p.api.signIn(email, password)
        if (!r.body.ok) return { ok: false, message: r.status === 0 ? 'No connection. Check your signal and try again.' : r.body.message }
        await setSetting('demo', null)
        setPair(p)
        await loadMe(p.api)
        setStatus('signedIn')
        return { ok: true }
      },
      enterDemo: async () => {
        const p = build(true)
        await setSetting('demo', '1')
        setPair(p)
        await loadMe(p.api)
        setStatus('signedIn')
      },
      signOut: async () => {
        await stopTracking().catch(() => {})
        await pair.api.signOut(pushToken.current).catch(() => {})
        await setSetting('demo', null)
        await setSetting('activeShift', null)
        setMe(null)
        setPair(build(false))
        setStatus('signedOut')
      },
    }),
    [status, pair, me, online, queue, rejected, loadMe],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside AppProvider')
  return v
}

/** Load something from the API for a screen, with a reload. */
export function useLoad<T>(fn: (api: WalkerApi) => Promise<{ status: number; body: { ok: true; data: T } | { ok: false; code: string; message: string } }>, deps: unknown[] = []) {
  const { api } = useApp()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<{ code: string; message: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const reload = useCallback(async () => {
    setLoading(true)
    const r = await fn(api)
    if (r.body.ok) {
      setData(r.body.data)
      setError(null)
    } else setError({ code: r.body.code, message: r.body.message })
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, ...deps])
  useEffect(() => {
    void reload()
  }, [reload])
  return { data, error, loading, reload }
}
