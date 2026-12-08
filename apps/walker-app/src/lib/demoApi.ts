import { payBreakdown, type AccessView, type ApiResult, type DogView, type EarningsView, type MeView, type MyShiftDetailView, type MyShiftView, type OfferView, type RouteOptionView, type ShiftCardView, type TodayView } from '@opc/core'
import { defaults as defaultConfig, type Config } from '@opc/config'
import { addLocalDays, localDate, weekStartMonday, destination, toPolyline } from '@opc/core'
import type { BoardFilters, IncidentBody, PayDetail, Res, ShiftDetail, SignedIn, WalkerApi } from './api'

/**
 * W-17 demo mode: the whole app on sample data, on the phone. Nothing reaches the server, no walk is real
 * and no money moves. Pay figures are labelled as samples on screen. Simulate arrival stands in for
 * walking to the house.
 */

export const DEMO_BANNER = 'Demo mode. Sample walks, no real money.'
const HOME = { lat: 39.7181, lng: -84.1766 }

type DemoWalk = MyShiftDetailView & { board?: ShiftCardView }

const ok = <T>(data: T, status = 200): Res<T> => ({ status, body: { ok: true, data } })
const fail = <T>(code: string, message: string, status = 409): Res<T> => ({ status, body: { ok: false, code, message } as ApiResult<T> })

function dog(id: string, name: string, breed: string, size: DogView['sizeClass']): DogView {
  return { id, name, breed, sizeClass: size, biteHistory: false, reactiveTo: [], leashBehavior: 'Pulls a little at the start', specialInstructions: 'Likes the creek path.', medications: null }
}

function card(id: string, startIn: number, now: Date, o: Partial<ShiftCardView> = {}): ShiftCardView {
  return {
    id,
    serviceCode: 'walk30',
    serviceName: '30 minute walk',
    start: new Date(now.getTime() + startIn * 3600_000).toISOString(),
    durationMin: 30,
    walkerMinutes: 35,
    dogCount: 1,
    dogSizes: ['medium'],
    area: 'Oakwood, near Shafor Park',
    distanceMiles: 0.6,
    payCents: 1167,
    rateCentsPerHr: 2000,
    rising: false,
    favorite: false,
    ratingAvg: 4.8,
    ratingCount: 12,
    recentNotes: ['Friendly and easy on the leash.'],
    biteHistory: false,
    reactiveTo: [],
    version: 1,
    ...o,
  }
}

function loops(): RouteOptionView[] {
  return [0, 120, 240].map((b, i) => {
    const pts = [HOME, destination(HOME, b, 500), destination(HOME, b + 50, 700), destination(HOME, b + 100, 500), HOME]
    return { id: `demo-route-${i}`, optionIndex: i, distanceM: 1800 + i * 150, durationS: 1500 + i * 120, polyline: toPolyline(pts) }
  })
}

export class DemoApi implements WalkerApi {
  readonly mode = 'demo' as const
  private walks = new Map<string, DemoWalk>()
  private openWalks: ShiftCardView[]
  private favorites = new Set<string>()
  private completed: { id: string; payCents: number; start: string }[] = []
  private photoN = 0
  private offerList: OfferView[] = []
  readonly incidents: IncidentBody[] = []

  constructor(
    private clock: () => Date = () => new Date(),
    private cfg: Config = defaultConfig,
  ) {
    const now = this.clock()
    this.openWalks = [
      card('demo-open-1', 3, now),
      card('demo-open-2', 26, now, { serviceCode: 'walk60', serviceName: '60 minute walk', durationMin: 60, walkerMinutes: 65, payCents: 2167, distanceMiles: 1.1, area: 'Oakwood, Far Hills' }),
      card('demo-open-3', 50, now, { dogCount: 2, dogSizes: ['small', 'large'], payCents: 1517, rateCentsPerHr: 2600, rising: true, area: 'Oakwood, Patterson' }),
    ]
    this.walks.set('demo-mine-1', this.mine('demo-mine-1', 0.25, now))
    const offered = card('demo-offer-1', 28, now, { area: 'Oakwood, Shafor Park', payCents: 1640 })
    this.offerList = [{ offerId: 'demo-offer-1', expiresAt: new Date(now.getTime() + 2 * 3600_000).toISOString(), reason: 'You walked these dogs before.', shift: offered }]
  }

  private mine(id: string, startIn: number, now: Date, from?: ShiftCardView): DemoWalk {
    const start = from ? new Date(from.start) : new Date(now.getTime() + startIn * 3600_000)
    const rate = from?.rateCentsPerHr ?? 2000
    const pay = from?.payCents ?? 1167
    const minutes = from?.walkerMinutes ?? 35
    return {
      kind: 'mine',
      id,
      state: 'claimed',
      serviceName: from?.serviceName ?? '30 minute walk',
      start: start.toISOString(),
      durationMin: from?.durationMin ?? 30,
      walkerMinutes: minutes,
      claimSource: 'board',
      lockedPayCents: pay,
      lockedRateCentsPerHr: rate,
      breakdown: payBreakdown({ rateCentsPerHr: rate, payCents: pay, walkerMinutes: minutes, start, at: now, cfg: this.cfg }),
      address: { line: '1 Sample Ave, Oakwood', lat: HOME.lat, lng: HOME.lng },
      ownerFirstName: 'Jordan',
      accessMethod: 'lockbox',
      accessNotes: { parking: 'Park on the street.', pet_location: 'Crate in the kitchen', leash: 'Hook by the door', waste_bags: 'Basket by the door', water_food: null, other_pets: 'A cat who stays upstairs' },
      dogs: [dog(`${id}-dog`, 'Maple', 'Beagle mix', 'medium')],
      release: { hoursUntilStart: startIn, penalized: false, deductionCents: 0, strike: false, waiverHours: 0, weatherHold: false },
      walk: { arrivedAt: null, walkStartedAt: null, halfwayDueAt: null, halfwayDoneAt: null, returnedAt: null, completedAt: null, routeOptionId: null, ownRoute: false },
      demoShift: true,
    }
  }

  private myView(w: DemoWalk): MyShiftView {
    return {
      id: w.id,
      state: w.state,
      serviceName: w.serviceName,
      start: w.start,
      durationMin: w.durationMin,
      dogNames: w.dogs.map((d) => d.name),
      payCents: w.lockedPayCents,
      rateCentsPerHr: w.lockedRateCentsPerHr,
      claimSource: w.claimSource,
      cancelledBy: null,
      bonusCents: 0,
    }
  }

  private walk(id: string) {
    return this.walks.get(id)
  }

  private step<T>(id: string, from: string[], fn: (w: DemoWalk) => T): Res<T> {
    const w = this.walk(id)
    if (!w) return fail('FORBIDDEN', 'This is not your walk', 403)
    if (!from.includes(w.state)) return fail('ILLEGAL_TRANSITION', 'That step does not fit this walk right now.')
    return ok(fn(w))
  }

  async signIn(): Promise<Res<SignedIn>> {
    return ok({ accessToken: 'demo', refreshToken: 'demo', expiresAt: 0, session: { userId: 'demo', firstName: 'Sam', status: 'active', demo: true } })
  }
  async signOut() {}

  async me(): Promise<Res<MeView>> {
    const items = [
      { key: 'application', title: 'Application approved', body: 'You are approved to walk with us.', done: true, required: true },
      { key: 'agreement', title: 'Walker agreement', body: 'Signed.', done: true, required: true },
      { key: 'training', title: 'Training', body: 'Finished.', done: true, required: true },
      { key: 'availability', title: 'Your availability', body: 'Set.', done: true, required: false },
    ]
    return ok({ userId: 'demo', firstName: 'Sam', status: 'active', approved: true, demo: true, boardLocked: false, solo: false, lockedReason: null, checklist: { items, done: 4, total: 4, complete: true } })
  }

  async today(): Promise<Res<TodayView>> {
    const now = this.clock()
    const mine = [...this.walks.values()].filter((w) => w.state !== 'complete' && w.state !== 'cancelled').sort((a, b) => a.start.localeCompare(b.start))
    const day = localDate(now)
    return ok({
      greetingName: 'Sam',
      now: now.toISOString(),
      next: mine[0] ? this.myView(mine[0]) : null,
      today: mine.filter((w) => localDate(new Date(w.start)) === day).map((w) => this.myView(w)),
      nearMe: this.openWalks.slice(0, 3),
      weekEarnedCents: this.completed.reduce((t, c) => t + c.payCents, 0),
      weekWalks: this.completed.length,
      standing: { activeStrikes: 0, limit: 3, deactivated: false },
      holds: [],
      urgentOpen: this.openWalks.filter((b) => new Date(b.start).getTime() - now.getTime() < 6 * 3600_000).length,
      boardLocked: false,
      solo: false,
    })
  }

  async board(f: BoardFilters) {
    let rows = this.openWalks.map((b) => ({ ...b, favorite: this.favorites.has(b.id) }))
    if (f.favorites) rows = rows.filter((r) => r.favorite)
    if (f.sort === 'pay') rows.sort((a, b) => b.payCents - a.payCents)
    if (f.sort === 'distance') rows.sort((a, b) => (a.distanceMiles ?? 99) - (b.distanceMiles ?? 99))
    return ok(rows)
  }
  async favorite(id: string, on: boolean) {
    if (on) this.favorites.add(id)
    else this.favorites.delete(id)
    return ok({ favorite: on })
  }
  async myShifts(tab: 'upcoming' | 'completed' | 'cancelled') {
    const want = tab === 'upcoming' ? ['claimed', 'arrived', 'walking', 'dropping_off'] : tab === 'completed' ? ['complete'] : ['cancelled']
    return ok([...this.walks.values()].filter((w) => want.includes(w.state)).map((w) => this.myView(w)))
  }
  async shift(id: string): Promise<Res<ShiftDetail>> {
    const w = this.walk(id)
    if (w) {
      if (w.state === 'arrived' && w.walk.arrivedAt) {
        return ok({ ...w, ownerNoShow: { bonusCents: 500, feePct: 100, waitEndsAt: new Date(Date.parse(w.walk.arrivedAt) + 15 * 60_000).toISOString() } })
      }
      return ok(w)
    }
    const b = this.openWalks.find((x) => x.id === id)
    if (!b) return fail('NOT_FOUND', 'This walk is no longer available.', 404)
    return ok({
      kind: 'open',
      shift: b,
      breakdown: payBreakdown({ rateCentsPerHr: b.rateCentsPerHr, payCents: b.payCents, walkerMinutes: b.walkerMinutes, start: new Date(b.start), at: this.clock(), cfg: this.cfg }),
    })
  }
  async claim(id: string): Promise<Res<{ lockedPayCents: number; lockedRateCentsPerHr: number }> & { lost?: { nextBest: ShiftCardView[] } }> {
    const b = this.openWalks.find((x) => x.id === id)
    if (!b) return { ...fail<{ lockedPayCents: number; lockedRateCentsPerHr: number }>('ALREADY_CLAIMED', 'Another walker just took this walk.'), lost: { nextBest: this.openWalks.slice(0, 3) } }
    this.openWalks = this.openWalks.filter((x) => x.id !== id)
    this.walks.set(id, this.mine(id, 0, this.clock(), b))
    return ok({ lockedPayCents: b.payCents, lockedRateCentsPerHr: b.rateCentsPerHr })
  }
  async offers() {
    return ok(this.offerList)
  }
  async respondOffer(id: string, action: 'accept' | 'decline', _key?: string) {
    const o = this.offerList.find((x) => x.offerId === id)
    if (!o) return fail('NOT_FOUND', 'This offer has ended.', 404)
    this.offerList = this.offerList.filter((x) => x.offerId !== id)
    if (action === 'accept') this.walks.set(o.shift.id, this.mine(o.shift.id, 0, this.clock(), o.shift))
    return ok({ accepted: action === 'accept' })
  }
  async release(id: string) {
    const w = this.walk(id)
    if (!w || w.state !== 'claimed') return fail('ILLEGAL_TRANSITION', 'Only an upcoming walk can be released.')
    this.walks.delete(id)
    return ok({ released: true })
  }
  async routes() {
    return ok({ routes: loops(), cached: true })
  }
  async chooseRoute(id: string, choice: { routeOptionId: string } | { own: true }) {
    return this.step(id, ['claimed', 'arrived'], (w) => {
      w.walk = { ...w.walk, routeOptionId: 'own' in choice ? null : choice.routeOptionId, ownRoute: 'own' in choice }
      return { chosen: true }
    })
  }
  async access(id: string): Promise<Res<AccessView>> {
    const w = this.walk(id)
    if (!w) return fail('FORBIDDEN', 'This is not your walk', 403)
    return ok({ method: 'lockbox', values: { lockboxCode: '1234 (sample)', keyLocation: 'Lockbox on the back gate' }, notes: w.accessNotes })
  }
  async arrive(id: string, b: { manual: boolean }) {
    return this.step(id, ['claimed'], (w) => {
      w.state = 'arrived'
      w.walk = { ...w.walk, arrivedAt: this.clock().toISOString() }
      return { arrived_at: w.walk.arrivedAt, flagged: b.manual }
    })
  }
  async simulateArrival(id: string) {
    return this.arrive(id, { manual: true })
  }
  async start(id: string) {
    const w = this.walk(id)
    if (w && !w.walk.routeOptionId && !w.walk.ownRoute) return fail('ROUTE_REQUIRED', 'Pick a route before you start.')
    return this.step(id, ['arrived'], (x) => {
      const now = this.clock()
      x.state = 'walking'
      x.walk = { ...x.walk, walkStartedAt: now.toISOString(), halfwayDueAt: new Date(now.getTime() + x.durationMin * 30_000).toISOString() }
      return { halfway_due_at: x.walk.halfwayDueAt }
    })
  }
  async points(id: string, pts: unknown[]) {
    return this.step(id, ['arrived', 'walking', 'dropping_off'], () => ({ stored: pts.length, discarded: 0 }))
  }
  async uploadPhoto(id: string) {
    if (!this.walk(id)) return fail<{ path: string }>('FORBIDDEN', 'This is not your walk', 403)
    return ok({ path: `${id}/demo-${++this.photoN}.jpg` }, 201)
  }
  async halfway(id: string, b: { photoPath: string; note: string }) {
    if (!b.photoPath || !b.note.trim()) return fail('INVALID_INPUT', 'Add a photo and a note', 422)
    return this.step(id, ['walking'], (w) => {
      w.walk = { ...w.walk, halfwayDoneAt: this.clock().toISOString() }
      return {}
    })
  }
  async returned(id: string) {
    return this.step(id, ['walking'], (w) => {
      w.state = 'dropping_off'
      w.walk = { ...w.walk, returnedAt: this.clock().toISOString() }
      return {}
    })
  }
  async dropoff(id: string, b: { photoPath: string; note: string; ratings: { dogId: string; stars: number; tags: string[]; note: string }[] }) {
    const w = this.walk(id)
    if (w && w.dogs.some((d) => !b.ratings.find((r) => r.dogId === d.id))) return fail<{ payCents: number; distanceM: number; durationS: number }>('INVALID_INPUT', 'Rate every dog on the walk', 422)
    return this.step(id, ['dropping_off'], (x) => {
      const now = this.clock()
      x.state = 'complete'
      x.walk = { ...x.walk, completedAt: now.toISOString() }
      this.completed.push({ id: x.id, payCents: x.lockedPayCents, start: x.start })
      const dur = x.walk.walkStartedAt ? Math.round((now.getTime() - Date.parse(x.walk.walkStartedAt)) / 1000) : 0
      return { payCents: x.lockedPayCents, distanceM: 1850, durationS: dur }
    })
  }
  async ownerNoShow(id: string) {
    const w = this.walk(id)
    if (w?.state === 'arrived' && w.walk.arrivedAt && this.clock().getTime() - Date.parse(w.walk.arrivedAt) < 15 * 60_000) {
      return fail<{ bonusCents: number; feePct: number }>('TOO_SOON', 'Wait the full 15 minutes first.')
    }
    return this.step(id, ['arrived'], (x) => {
      x.state = 'cancelled'
      return { bonusCents: 500, feePct: 100 }
    })
  }
  async incident(b: IncidentBody) {
    this.incidents.push(b)
    return ok({ incident_id: `demo-incident-${this.incidents.length}` }, 201)
  }
  async earnings(week?: string): Promise<Res<EarningsView>> {
    const now = this.clock()
    const start = weekStartMonday(week ?? localDate(now))
    const lines = this.completed.map((c) => ({ id: `line-${c.id}`, shiftId: c.id, kind: 'shift', earnedOn: localDate(new Date(c.start)), payCents: c.payCents, serviceName: '30 minute walk', start: c.start, status: 'pending' }))
    const gross = lines.reduce((t, l) => t + l.payCents, 0)
    const hours = this.completed.length * (35 / 60)
    return ok({
      weekStart: start,
      weekEnd: addLocalDays(start, 6),
      prevWeek: addLocalDays(start, -7),
      nextWeek: null,
      lines,
      deductions: [],
      grossCents: gross,
      deductionCents: 0,
      netCents: gross,
      pendingCents: gross,
      paidCents: 0,
      yearToDateCents: gross,
      walks: lines.length,
      hours: Math.round(hours * 10) / 10,
      averagePerHourCents: hours ? Math.round(gross / hours) : null,
    })
  }
  async payDetail(id: string): Promise<Res<PayDetail>> {
    const w = this.walk(id)
    if (!w) return fail('NOT_FOUND', 'We could not find pay for this walk.', 404)
    const done = w.state === 'complete'
    return ok({
      shiftId: id,
      serviceName: w.serviceName,
      start: w.start,
      state: w.state,
      lockedPayCents: w.lockedPayCents,
      overrideCents: null,
      breakdown: w.breakdown,
      lines: done ? [{ kind: 'shift', payCents: w.lockedPayCents, earnedOn: localDate(new Date(w.start)), status: 'pending' }] : [],
      deductions: [],
      walkedSeconds: null,
      distanceM: done ? 1850 : null,
      totalCents: done ? w.lockedPayCents : 0,
    })
  }
  async registerPush() {
    return ok({ registered: false })
  }
}
