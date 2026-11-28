import {
  IDEMPOTENCY_HEADER,
  type AccessView,
  type ApiResult,
  type ClaimLostView,
  type ClaimView,
  type DropoffView,
  type EarningsView,
  type MeView,
  type MyShiftView,
  type OfferView,
  type PayBreakdownView,
  type PointOut,
  type RouteOptionView,
  type ShiftCardView,
  type ShiftDetailView,
  type TodayView,
} from '@opc/core'

/**
 * The walker API as the app sees it. Two implementations share this interface: HttpApi talks to
 * /api/walker on the web server with a bearer token, and DemoApi (W-17) answers from sample data on the
 * phone, so demo mode never touches real walks or money.
 *
 * Every call answers the HTTP status with the body, because the offline queue decides from both whether
 * to retry (a 5xx or no network) or drop a step the server refused (a 409 or 422).
 */

export type Res<T> = { status: number; body: ApiResult<T> }
export type Tokens = { accessToken: string; refreshToken: string; expiresAt: number }
export type SessionInfo = { userId: string; firstName: string | null; status: 'active' | 'pending' | 'deactivated'; demo: boolean }
export type SignedIn = Tokens & { session: SessionInfo }

export type BoardFilters = { day?: string; service?: string; miles?: number; size?: string; favorites?: boolean; sort?: 'soonest' | 'pay' | 'distance' }
export type OwnerNoShowTerms = { bonusCents: number; feePct: number; waitEndsAt: string } | null
export type ShiftDetail = ShiftDetailView & { ownerNoShow?: OwnerNoShowTerms }
export type PhotoSource = { uri: string }
/** The codes the web server's incident route takes (apps/web lib/incidentTypes.ts); the app shows a shorter list. */
export type IncidentType = 'dog_loose' | 'bite' | 'dog_injury' | 'walker_hurt' | 'owner_emergency' | 'access_problem' | 'unsafe' | 'property' | 'other'
export type IncidentBody = { shiftId: string | null; type: IncidentType; severity: 'info' | 'urgent' | 'emergency'; note: string; photos: string[] }
/** W-10, the JSON of loadPayDetail on the web server. */
export type PayDetail = {
  shiftId: string
  serviceName: string
  start: string
  state: string
  lockedPayCents: number
  overrideCents: number | null
  breakdown: PayBreakdownView | null
  lines: { kind: string; payCents: number; earnedOn: string; status: string }[]
  deductions: { amountCents: number; reason: string; waived: boolean; waivedReason: string | null }[]
  walkedSeconds: number | null
  distanceM: number | null
  totalCents: number
}

export interface WalkerApi {
  readonly mode: 'live' | 'demo'
  signIn(email: string, password: string): Promise<Res<SignedIn>>
  signOut(pushToken?: string | null): Promise<void>
  me(): Promise<Res<MeView>>
  today(): Promise<Res<TodayView>>
  board(f: BoardFilters): Promise<Res<ShiftCardView[]>>
  favorite(shiftId: string, on: boolean): Promise<Res<{ favorite: boolean }>>
  myShifts(tab: 'upcoming' | 'completed' | 'cancelled'): Promise<Res<MyShiftView[]>>
  shift(shiftId: string): Promise<Res<ShiftDetail>>
  claim(shiftId: string): Promise<Res<ClaimView> & { lost?: ClaimLostView }>
  offers(): Promise<Res<OfferView[]>>
  respondOffer(offerId: string, action: 'accept' | 'decline', key: string): Promise<Res<unknown>>
  release(shiftId: string, reason: 'schedule' | 'sick' | 'transport' | 'other', key: string): Promise<Res<unknown>>
  routes(shiftId: string): Promise<Res<{ routes: RouteOptionView[]; cached: boolean }>>
  chooseRoute(shiftId: string, choice: { routeOptionId: string } | { own: true }, key: string): Promise<Res<unknown>>
  access(shiftId: string): Promise<Res<AccessView>>
  arrive(shiftId: string, b: { manual: boolean; lat?: number | null; lng?: number | null }, key: string): Promise<Res<unknown>>
  start(shiftId: string, b: { manual: boolean }, key: string): Promise<Res<unknown>>
  points(shiftId: string, points: PointOut[], key: string): Promise<Res<{ stored: number; discarded: number }>>
  uploadPhoto(shiftId: string, photo: PhotoSource, key: string): Promise<Res<{ path: string }>>
  halfway(shiftId: string, b: { photoPath: string; note: string }, key: string): Promise<Res<unknown>>
  returned(shiftId: string, key: string): Promise<Res<unknown>>
  dropoff(
    shiftId: string,
    b: { photoPath: string; note: string; ratings: { dogId: string; stars: number; tags: string[]; note: string }[] },
    key: string,
  ): Promise<Res<DropoffView>>
  ownerNoShow(shiftId: string): Promise<Res<{ bonusCents: number; feePct: number }>>
  simulateArrival(shiftId: string): Promise<Res<unknown>>
  incident(b: IncidentBody, key: string): Promise<Res<{ incident_id?: string }>>
  earnings(week?: string): Promise<Res<EarningsView>>
  payDetail(shiftId: string): Promise<Res<PayDetail>>
  registerPush(token: string, platform: 'ios' | 'android'): Promise<Res<unknown>>
}

export interface TokenStore {
  get(): Promise<Tokens | null>
  set(t: Tokens): Promise<void>
  clear(): Promise<void>
}

export function memoryTokenStore(initial: Tokens | null = null): TokenStore {
  let t = initial
  return {
    get: async () => t,
    set: async (n) => void (t = n),
    clear: async () => void (t = null),
  }
}

const NETWORK: ApiResult<never> = { ok: false, code: 'NETWORK', message: 'No connection. We will try again.' }

type Opts = { body?: unknown; key?: string; raw?: Blob | Uint8Array; contentType?: string; auth?: boolean }

export class HttpApi implements WalkerApi {
  readonly mode = 'live' as const
  /** Called when the session cannot be refreshed, so the app can show sign-in. */
  onSignedOut: () => void = () => {}

  constructor(
    private baseUrl: string,
    private tokens: TokenStore,
    private fetcher: typeof fetch = (...a) => fetch(...a),
    private readPhoto: (p: PhotoSource) => Promise<Blob> = async (p) => (await fetch(p.uri)).blob(),
  ) {}

  private url(path: string) {
    return `${this.baseUrl.replace(/\/$/, '')}/api/walker${path}`
  }

  private async send<T>(method: string, path: string, o: Opts = {}, retried = false): Promise<Res<T>> {
    const headers: Record<string, string> = { accept: 'application/json' }
    const t = o.auth === false ? null : await this.tokens.get()
    if (t) headers.authorization = `Bearer ${t.accessToken}`
    if (o.key) headers[IDEMPOTENCY_HEADER] = o.key
    let body: BodyInit | undefined
    if (o.raw) {
      body = o.raw as BodyInit
      headers['content-type'] = o.contentType ?? 'image/jpeg'
    } else if (o.body !== undefined) {
      body = JSON.stringify(o.body)
      headers['content-type'] = 'application/json'
    }
    let res: Response
    try {
      res = await this.fetcher(this.url(path), { method, headers, body })
    } catch {
      return { status: 0, body: NETWORK }
    }
    if (res.status === 401 && t && !retried && o.auth !== false) {
      if (await this.refresh(t)) return this.send(method, path, o, true)
      await this.tokens.clear()
      this.onSignedOut()
    }
    let json: ApiResult<T>
    try {
      json = (await res.json()) as ApiResult<T>
    } catch {
      json = { ok: false, code: res.status >= 500 ? 'INTERNAL' : 'BAD_RESPONSE', message: 'The server sent an answer we could not read.' }
    }
    return { status: res.status, body: json }
  }

  private async refresh(t: Tokens): Promise<boolean> {
    const r = await this.send<SignedIn>('POST', '/session/refresh', { body: { refreshToken: t.refreshToken }, auth: false }, true)
    if (!r.body.ok) return false
    const { accessToken, refreshToken, expiresAt } = r.body.data
    await this.tokens.set({ accessToken, refreshToken, expiresAt })
    return true
  }

  async signIn(email: string, password: string) {
    const r = await this.send<SignedIn>('POST', '/session', { body: { email, password }, auth: false })
    if (r.body.ok) await this.tokens.set({ accessToken: r.body.data.accessToken, refreshToken: r.body.data.refreshToken, expiresAt: r.body.data.expiresAt })
    return r
  }
  async signOut(pushToken?: string | null) {
    await this.send('DELETE', `/session${pushToken ? `?pushToken=${encodeURIComponent(pushToken)}` : ''}`)
    await this.tokens.clear()
  }
  me = () => this.send<MeView>('GET', '/me')
  today = () => this.send<TodayView>('GET', '/today')
  board(f: BoardFilters) {
    const q = new URLSearchParams()
    if (f.day) q.set('day', f.day)
    if (f.service) q.set('service', f.service)
    if (f.miles) q.set('miles', String(f.miles))
    if (f.size) q.set('size', f.size)
    if (f.favorites) q.set('favorites', '1')
    if (f.sort) q.set('sort', f.sort)
    const s = q.toString()
    return this.send<ShiftCardView[]>('GET', `/board${s ? `?${s}` : ''}`)
  }
  favorite = (id: string, on: boolean) => this.send<{ favorite: boolean }>('POST', `/board/${id}/favorite`, { body: { on } })
  myShifts = (tab: 'upcoming' | 'completed' | 'cancelled') => this.send<MyShiftView[]>('GET', `/shifts?tab=${tab}`)
  shift = (id: string) => this.send<ShiftDetail>('GET', `/shifts/${id}`)
  async claim(id: string): Promise<Res<ClaimView> & { lost?: ClaimLostView }> {
    const r = await this.send<ClaimView>('POST', `/shifts/${id}/claim`, { body: {} })
    const lost = !r.body.ok ? (r.body.data as ClaimLostView | undefined) : undefined
    return lost?.nextBest ? { ...r, lost } : r
  }
  offers = () => this.send<OfferView[]>('GET', '/offers')
  respondOffer = (id: string, action: 'accept' | 'decline', key: string) => this.send('POST', `/offers/${id}`, { body: { action }, key })
  release = (id: string, reason: 'schedule' | 'sick' | 'transport' | 'other', key: string) => this.send('POST', `/shifts/${id}/release`, { body: { reason }, key })
  routes = (id: string) => this.send<{ routes: RouteOptionView[]; cached: boolean }>('GET', `/shifts/${id}/routes`)
  chooseRoute = (id: string, choice: { routeOptionId: string } | { own: true }, key: string) => this.send('POST', `/shifts/${id}/route-choice`, { body: choice, key })
  access = (id: string) => this.send<AccessView>('POST', `/shifts/${id}/access`, { body: {} })
  arrive = (id: string, b: { manual: boolean; lat?: number | null; lng?: number | null }, key: string) => this.send('POST', `/shifts/${id}/arrive`, { body: b, key })
  start = (id: string, b: { manual: boolean }, key: string) => this.send('POST', `/shifts/${id}/start`, { body: b, key })
  points = (id: string, points: PointOut[], key: string) => this.send<{ stored: number; discarded: number }>('POST', `/shifts/${id}/points`, { body: { points }, key })
  async uploadPhoto(id: string, photo: PhotoSource, key: string) {
    let blob: Blob
    try {
      blob = await this.readPhoto(photo)
    } catch {
      return { status: 422, body: { ok: false as const, code: 'PHOTO_MISSING', message: 'The photo could not be read. Take it again.' } }
    }
    return this.send<{ path: string }>('POST', `/shifts/${id}/photos`, { raw: blob, contentType: blob.type || 'image/jpeg', key })
  }
  halfway = (id: string, b: { photoPath: string; note: string }, key: string) => this.send('POST', `/shifts/${id}/halfway`, { body: b, key })
  returned = (id: string, key: string) => this.send('POST', `/shifts/${id}/return`, { body: {}, key })
  dropoff = (id: string, b: { photoPath: string; note: string; ratings: { dogId: string; stars: number; tags: string[]; note: string }[] }, key: string) =>
    this.send<DropoffView>('POST', `/shifts/${id}/dropoff`, { body: b, key })
  ownerNoShow = (id: string) => this.send<{ bonusCents: number; feePct: number }>('POST', `/shifts/${id}/owner-no-show`, { body: { confirm: true } })
  simulateArrival = (id: string) => this.send('POST', `/shifts/${id}/simulate-arrival`, { body: {} })
  /** The problem report route is built alongside the admin incident queue (W-14). */
  incident = (b: IncidentBody, key: string) => this.send<{ incident_id?: string }>('POST', `/incidents`, { body: b, key })
  earnings = (week?: string) => this.send<EarningsView>('GET', `/earnings${week ? `?week=${week}` : ''}`)
  payDetail = (id: string) => this.send<PayDetail>('GET', `/earnings/${id}`)
  registerPush = (token: string, platform: 'ios' | 'android') => this.send('POST', '/push-token', { body: { token, platform } })
}
