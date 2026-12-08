import 'server-only'
import type { Config, SizeClass } from '@opc/config'
import {
  addLocalDays,
  boardView as filterAndSort,
  localDate,
  ownerCancelFee,
  payBreakdown,
  releaseQuote,
  walkerCancelBonus,
  weekStartMonday,
  type BoardQuery,
  type ClaimLostView,
  type ClaimView,
  type DogView,
  type EarningsView,
  type MeView,
  type MyShiftDetailView,
  type MyShiftView,
  type ShiftCardView,
  type ShiftDetailView,
  type TodayView,
} from '@opc/core'
import { rpc, withService, withUser, type RpcResult, type Tx } from '@/lib/db'
import { lockedReason, onboardingChecklist, readActiveHolds, readMyShifts, readStanding, readStatus, type MyShift } from '@/lib/walker'
import { readBoard, nextBest, type BoardShift } from '@/lib/walkerBoard'
import { readEarnings, weekOf } from '@/lib/walkerEarnings'
import type { AppSession } from '@/lib/walkerToken'

/**
 * What the walker app's screens read (W-01 to W-10). Everything runs as the signed-in walker under
 * row-level security, reusing the walker web's readers, and is shaped into the JSON views in
 * packages/core/walkerApi.ts. No customer price, owner contact or access detail is ever in these views;
 * access details come only from the reveal route.
 */

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export function cardView(b: BoardShift): ShiftCardView {
  return {
    id: b.id,
    serviceCode: b.serviceCode,
    serviceName: b.serviceName,
    start: b.start.toISOString(),
    durationMin: b.durationMin,
    walkerMinutes: b.walkerMinutes,
    dogCount: b.dogCount,
    dogSizes: b.dogSizes,
    area: b.area,
    distanceMiles: b.distanceMiles,
    payCents: b.payCents,
    rateCentsPerHr: b.rateCentsPerHr,
    rising: b.rising,
    favorite: b.favorite,
    ratingAvg: b.ratingAvg,
    ratingCount: b.ratingCount,
    recentNotes: b.recentNotes,
    biteHistory: b.biteHistory,
    reactiveTo: b.reactiveTo,
    version: b.version,
  }
}

export function myShiftView(m: MyShift): MyShiftView {
  return {
    id: m.id,
    state: m.state,
    serviceName: m.serviceName,
    start: m.start.toISOString(),
    durationMin: m.durationMin,
    dogNames: m.dogNames,
    payCents: m.payCents,
    rateCentsPerHr: m.rateCentsPerHr,
    claimSource: m.claimSource,
    cancelledBy: m.cancelledBy,
    bonusCents: m.bonusCents,
  }
}

// ---------- W-01 ----------

const WEB_PATHS: Record<string, string> = { agreement: '/walker/agreement', training: '/walker/training', availability: '/walker/availability' }

export async function meView(s: AppSession, cfg: Config): Promise<MeView | null> {
  const st = await withUser(s.userId, (c) => readStatus(c, s.userId, cfg))
  if (!st) return null
  const list = onboardingChecklist(st)
  return {
    userId: s.userId,
    firstName: st.firstName,
    status: st.status,
    approved: st.approved,
    demo: s.demo,
    boardLocked: st.claimBlock != null,
    solo: cfg.solo.enabled,
    lockedReason: lockedReason(st.claimBlock),
    checklist: {
      items: list.items.map((i) => ({ key: i.key, title: i.title, body: i.body, done: i.done, required: i.required, webPath: WEB_PATHS[i.key], action: i.action })),
      done: list.done,
      total: list.total,
      complete: list.complete,
    },
  }
}

// ---------- W-02 ----------

export async function todayView(s: AppSession, cfg: Config, now = new Date()): Promise<TodayView> {
  return withUser(s.userId, async (c) => {
    const tz = cfg.timezone
    const st = await readStatus(c, s.userId, cfg)
    const upcoming = await readMyShifts(c, s.userId, 'upcoming', 50)
    const today = localDate(now, tz)
    const board = await readBoard(c, cfg, now)
    const near = filterAndSort(board, { sort: 'distance' }, tz).slice(0, 3)
    const earn = await readEarnings(c, s.userId, weekStartMonday(today), now, cfg)
    const standing = await readStanding(c, s.userId, cfg, now, st?.status === 'deactivated')
    const holds = await readActiveHolds(c, now)
    return {
      greetingName: st?.firstName ?? null,
      now: now.toISOString(),
      next: upcoming[0] ? myShiftView(upcoming[0]) : null,
      today: upcoming.filter((m) => localDate(m.start, tz) === today).map(myShiftView),
      nearMe: near.map(cardView),
      weekEarnedCents: earn.grossCents,
      weekWalks: earn.walks,
      standing: { activeStrikes: standing.summary.active, limit: standing.summary.threshold, deactivated: standing.summary.level === 'deactivated' },
      holds: holds.map((h) => ({ id: h.id, startsAt: h.startsAt.toISOString(), endsAt: h.endsAt.toISOString(), reason: h.reason })),
      urgentOpen: board.filter((b) => b.start.getTime() - now.getTime() < 6 * 3600_000).length,
      boardLocked: st?.claimBlock != null,
      solo: cfg.solo.enabled,
    }
  })
}

// ---------- W-03 ----------

export async function boardList(s: AppSession, cfg: Config, q: BoardQuery & { favoritesOnly?: boolean }, now = new Date()): Promise<ShiftCardView[]> {
  const rows = await withUser(s.userId, (c) => readBoard(c, cfg, now))
  const view = filterAndSort(rows, q, cfg.timezone)
  return (q.favoritesOnly ? view.filter((r) => r.favorite) : view).map(cardView)
}

export async function setFavorite(s: AppSession, shiftId: string, on: boolean): Promise<RpcResult<{ favorite: boolean }>> {
  return withUser(s.userId, async (c) => {
    if (on) {
      const visible = (await c.query(`select 1 from public.board_shifts() where id = $1`, [shiftId])).rowCount
      if (!visible) return { ok: false, code: 'NOT_FOUND', message: 'This walk is no longer on the board.' }
      await c.query(`insert into public.shift_favorites (walker_id, shift_id) values ($1, $2) on conflict do nothing`, [s.userId, shiftId])
    } else await c.query(`delete from public.shift_favorites where walker_id = $1 and shift_id = $2`, [s.userId, shiftId])
    return { ok: true, data: { favorite: on } }
  })
}

// ---------- W-05 ----------

export async function myShiftsList(s: AppSession, tab: 'upcoming' | 'completed' | 'cancelled'): Promise<MyShiftView[]> {
  return (await withUser(s.userId, (c) => readMyShifts(c, s.userId, tab))).map(myShiftView)
}

// ---------- W-04, W-06 ----------

async function inHold(c: Tx, start: Date) {
  return (await c.query(`select public.in_weather_hold($1) as h`, [start])).rows[0].h as boolean
}

type DetailRpc = {
  shift: Record<string, unknown>
  address: { address1: string | null; address2: string | null; city: string | null; state: string | null; zip: string | null; lat: number | null; lng: number | null }
  owner: { first_name: string | null }
  access_method: string | null
  access_notes: Record<string, string | null> | null
  dogs: Record<string, unknown>[]
}

const date = (v: unknown) => (v ? new Date(String(v)) : null)

function dogView(d: Record<string, unknown>): DogView {
  return {
    id: String(d.id),
    name: String(d.name),
    breed: (d.breed as string) ?? null,
    sizeClass: (d.size_class as SizeClass) ?? null,
    biteHistory: Boolean(d.bite_history),
    reactiveTo: (d.reactive_to as string[]) ?? [],
    leashBehavior: (d.leash_behavior as string) ?? null,
    specialInstructions: (d.special_instructions as string) ?? null,
    medications: (d.medications as string) ?? null,
  }
}

export async function shiftDetail(s: AppSession, shiftId: string, cfg: Config, now = new Date()): Promise<ShiftDetailView | null> {
  return withUser(s.userId, async (c) => {
    const mine = await rpc<DetailRpc>(c, 'walker_shift_detail', [shiftId])
    if (mine.ok) {
      const sh = mine.data.shift
      const start = new Date(String(sh.scheduled_start))
      const claimedAt = date(sh.claimed_at)
      const rate = Number(sh.locked_rate_cents_per_hr ?? sh.posted_rate_cents_per_hr ?? 0)
      const pay = Number(sh.pay_override_cents ?? sh.locked_pay_cents ?? sh.posted_pay_cents ?? 0)
      const svc = (await c.query(`select name from public.services where id = $1`, [sh.service_id])).rows[0]?.name ?? 'Walk'
      const a = mine.data.address
      const line = [a.address1, a.address2, a.city].filter(Boolean).join(', ')
      const view: MyShiftDetailView = {
        kind: 'mine',
        id: shiftId,
        state: String(sh.state),
        serviceName: svc,
        start: start.toISOString(),
        durationMin: Number(sh.duration_min),
        walkerMinutes: Number(sh.walker_minutes),
        claimSource: (sh.claim_source as string) ?? null,
        lockedPayCents: pay,
        lockedRateCentsPerHr: rate,
        breakdown: payBreakdown({ rateCentsPerHr: rate, payCents: pay, walkerMinutes: Number(sh.walker_minutes), start, at: claimedAt ?? now, cfg }),
        address: { line, lat: a.lat, lng: a.lng },
        ownerFirstName: mine.data.owner?.first_name ?? null,
        accessMethod: mine.data.access_method,
        accessNotes: mine.data.access_notes,
        dogs: mine.data.dogs.map(dogView),
        release: sh.state === 'claimed' ? releaseQuote(start, now, await inHold(c, start), cfg) : null,
        walk: {
          arrivedAt: iso(date(sh.arrived_at)),
          walkStartedAt: iso(date(sh.walk_started_at)),
          halfwayDueAt: iso(date(sh.halfway_due_at)),
          halfwayDoneAt: iso(date(sh.halfway_done_at)),
          returnedAt: iso(date(sh.returned_at)),
          completedAt: iso(date(sh.completed_at)),
          routeOptionId: (sh.route_option_id as string) ?? null,
          ownRoute: Boolean(sh.own_route),
        },
        demoShift: s.demo,
      }
      return view
    }
    if (mine.code === 'ACCESS_WINDOW_CLOSED') return { kind: 'past', id: shiftId }
    const open = (await readBoard(c, cfg, now)).find((r) => r.id === shiftId)
    if (!open) return null
    return {
      kind: 'open',
      shift: cardView(open),
      breakdown: payBreakdown({ rateCentsPerHr: open.rateCentsPerHr, payCents: open.payCents, walkerMinutes: open.walkerMinutes, start: open.start, at: now, cfg }),
    }
  })
}

/** P-12 claim. A lost race answers with the next best walks (P-30). */
export async function claim(s: AppSession, shiftId: string, cfg: Config, now = new Date()): Promise<RpcResult<ClaimView> & { lost?: ClaimLostView }> {
  const r = await withUser(s.userId, (c) => rpc<{ locked_pay_cents: number; locked_rate_cents_per_hr: number }>(c, 'claim_shift', [shiftId, 'board']))
  if (r.ok) return { ok: true, data: { lockedPayCents: r.data.locked_pay_cents, lockedRateCentsPerHr: r.data.locked_rate_cents_per_hr } }
  if (r.code === 'ALREADY_CLAIMED' || r.code === 'NOT_FOUND' || r.code === 'TOO_SOON') {
    const rows = await withUser(s.userId, (c) => readBoard(c, cfg, now))
    return { ...r, lost: { nextBest: nextBest(rows, shiftId).map(cardView) } }
  }
  return r
}

// ---------- P-15 owner not at the door ----------

/** What a no-show at the door would charge the owner (as a share, not the price) and pay the walker. */
export async function ownerNoShowTerms(shiftId: string, cfg: Config, now = new Date()) {
  // Trusted server read: the walker never sees the customer price, only the bonus it leads to.
  const row = await withService(async (c) => (await c.query(`select customer_price_cents, scheduled_start from public.shifts where id = $1`, [shiftId])).rows[0])
  if (!row) return null
  const fee = ownerCancelFee({ customerPriceCents: row.customer_price_cents, start: new Date(row.scheduled_start) }, now, cfg, { ownerNoShow: true })
  return { feeCents: fee.feeCents, feePct: fee.pct, bonusCents: walkerCancelBonus(fee.feeCents, cfg) }
}

export async function confirmOwnerNoShow(s: AppSession, shiftId: string, cfg: Config, now = new Date()): Promise<RpcResult<{ bonusCents: number; feePct: number }>> {
  const mine = await withUser(s.userId, async (c) => (await c.query(`select state from public.shifts where id = $1 and walker_id = $2`, [shiftId, s.userId])).rows[0])
  if (!mine) return { ok: false, code: 'FORBIDDEN', message: 'This is not your walk' }
  const terms = await ownerNoShowTerms(shiftId, cfg, now)
  if (!terms) return { ok: false, code: 'NOT_FOUND', message: 'Shift not found' }
  const r = await withService((c) => rpc<{ bonus_cents: number }>(c, 'system_owner_no_show', [shiftId, s.userId, terms.feeCents, terms.bonusCents]))
  return r.ok ? { ok: true, data: { bonusCents: r.data.bonus_cents, feePct: terms.feePct } } : r
}

// ---------- W-09 ----------

export async function earningsView(s: AppSession, week: string | undefined, cfg: Config, now = new Date()): Promise<EarningsView> {
  return withUser(s.userId, async (c) => {
    const start = weekOf(week, now, cfg.timezone)
    const e = await readEarnings(c, s.userId, start, now, cfg)
    const minutes = Number(
      (
        await c.query(
          `select coalesce(sum(s.walker_minutes), 0)::int as m from public.payout_lines pl join public.shifts s on s.id = pl.shift_id
            where pl.walker_id = $1 and pl.kind = 'shift' and pl.earned_on between $2::date and $3::date`,
          [s.userId, start, addLocalDays(start, 6)],
        )
      ).rows[0].m,
    )
    const shiftCents = e.lines.filter((l) => l.kind === 'shift').reduce((t, l) => t + l.payCents, 0)
    return {
      weekStart: e.weekStart,
      weekEnd: e.weekEnd,
      prevWeek: e.prevWeek,
      nextWeek: e.nextWeek,
      lines: e.lines.map((l) => ({ ...l, start: iso(l.start) })),
      deductions: e.deductions.map((d) => ({ id: d.id, shiftId: d.shiftId, amountCents: d.amountCents, reason: d.reason, createdAt: d.createdAt.toISOString(), start: iso(d.start) })),
      grossCents: e.grossCents,
      deductionCents: e.deductionCents,
      netCents: e.netCents,
      pendingCents: e.pendingCents,
      paidCents: e.paidCents,
      yearToDateCents: e.yearToDateCents,
      walks: e.walks,
      hours: Math.round((minutes / 60) * 100) / 100,
      averagePerHourCents: minutes > 0 ? Math.round((shiftCents * 60) / minutes) : null,
    }
  })
}
