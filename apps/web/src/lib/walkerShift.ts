import 'server-only'
import type { Config, SizeClass } from '@opc/config'
import { payBreakdown, releaseQuote, type PayBreakdown, type ReleaseQuote } from '@opc/core'
import { rpc, withService, withUser, type RpcResult, type Tx } from './db'
import { readBoard, type BoardShift } from './walkerBoard'

/**
 * Claim (WP-3.6), release (WP-3.7) and the shift detail (W-04). Claims and releases go through the SQL
 * functions: claim_shift makes one UPDATE ... WHERE state = 'open' under a per-walker advisory lock, so
 * a race has exactly one winner and pay locks from the posted values at that moment.
 */

export type ClaimData = { shift_id: string; locked_pay_cents: number; locked_rate_cents_per_hr: number; version: number }

export const claimShiftAs = (uid: string, shiftId: string): Promise<RpcResult<ClaimData>> =>
  withUser(uid, (c) => rpc<ClaimData>(c, 'claim_shift', [shiftId, 'board']))

export const acceptOfferAs = (uid: string, offerId: string): Promise<RpcResult<ClaimData>> =>
  withUser(uid, (c) => rpc<ClaimData>(c, 'accept_offer', [offerId]))

export const RELEASE_REASONS = [
  { value: 'schedule', label: 'My schedule changed' },
  { value: 'sick', label: 'I am unwell' },
  { value: 'transport', label: 'Travel or transport problem' },
  { value: 'other', label: 'Something else' },
] as const
export type ReleaseReasonValue = (typeof RELEASE_REASONS)[number]['value']

export const releaseShiftAs = (uid: string, shiftId: string, reason: ReleaseReasonValue) =>
  withUser(uid, (c) => rpc<{ penalized: boolean; deactivated: boolean }>(c, 'release_shift', [shiftId, reason]))

/**
 * Whether a weather hold covers this walk, ZIP-limited holds included, exactly as release_shift decides it.
 * Service role only to read the household's ZIP; callers have already checked the walk is the walker's.
 */
async function inHold(shiftId: string) {
  return withService(
    async (c) =>
      (
        await c.query(
          `select public.in_weather_hold(s.scheduled_start, h.zip) as h from public.shifts s join public.households h on h.id = s.household_id where s.id = $1`,
          [shiftId],
        )
      ).rows[0]?.h === true,
  )
}

/** P-13: what releasing would cost right now. Null when the walk is not the walker's to release. */
export async function releasePreview(uid: string, shiftId: string, cfg: Config, now = new Date()): Promise<ReleaseQuote | null> {
  const s = await withUser(uid, async (c) => (await c.query(`select scheduled_start, state from public.shifts where id = $1 and walker_id = $2`, [shiftId, uid])).rows[0])
  if (!s || s.state !== 'claimed') return null
  return releaseQuote(new Date(s.scheduled_start), now, await inHold(shiftId), cfg)
}

export async function setFavorite(uid: string, shiftId: string, on: boolean) {
  return withUser(uid, async (c) => {
    if (on) await c.query(`insert into public.shift_favorites (walker_id, shift_id) values ($1, $2) on conflict do nothing`, [uid, shiftId])
    else await c.query(`delete from public.shift_favorites where walker_id = $1 and shift_id = $2`, [uid, shiftId])
  })
}

// ---------- W-04 shift detail ----------

export type DogCard = {
  id: string
  name: string
  breed: string | null
  sizeClass: SizeClass | null
  biteHistory: boolean
  reactiveTo: string[]
  leashBehavior: string | null
  goodWithKids: 'yes' | 'no' | 'unsure' | null
  specialInstructions: string | null
  medications: string | null
}

export type MyShiftDetail = {
  kind: 'mine'
  id: string
  state: string
  serviceName: string
  start: Date
  durationMin: number
  walkerMinutes: number
  claimedAt: Date | null
  claimSource: string | null
  lockedPayCents: number
  lockedRateCentsPerHr: number
  breakdown: PayBreakdown
  address: { address1: string | null; address2: string | null; city: string | null; zip: string | null; lat?: number | null; lng?: number | null }
  /** Where the live walk is, for the web walk screen. ISO times, null until that step happens. */
  walk: { arrivedAt: string | null; walkStartedAt: string | null; halfwayDueAt: string | null; halfwayDoneAt: string | null; returnedAt: string | null; routeChosen: boolean }
  ownerFirstName: string | null
  accessMethod: string | null
  accessNotes: Record<string, string | null> | null
  dogs: DogCard[]
  release: ReleaseQuote | null
}

export type OpenShiftDetail = { kind: 'open'; shift: BoardShift; breakdown: PayBreakdown }
/** A walk of theirs that ended more than a day ago: the address is gone, the pay detail stays (W-10). */
export type PastShiftDetail = { kind: 'past'; id: string }

const isoOrNull = (v: unknown) => (v ? new Date(String(v)).toISOString() : null)

export async function loadShiftDetail(
  uid: string,
  shiftId: string,
  cfg: Config,
  now = new Date(),
): Promise<MyShiftDetail | OpenShiftDetail | PastShiftDetail | null> {
  return withUser(uid, async (c) => {
    const mine = await rpc<{
      shift: Record<string, unknown>
      address: MyShiftDetail['address']
      owner: { first_name: string | null }
      access_method: string | null
      access_notes: Record<string, string | null> | null
      dogs: Record<string, unknown>[]
    }>(c, 'walker_shift_detail', [shiftId])
    if (mine.ok) {
      const s = mine.data.shift
      const start = new Date(String(s.scheduled_start))
      const claimedAt = s.claimed_at ? new Date(String(s.claimed_at)) : null
      const rate = Number(s.locked_rate_cents_per_hr ?? s.posted_rate_cents_per_hr ?? 0)
      const pay = Number(s.pay_override_cents ?? s.locked_pay_cents ?? s.posted_pay_cents ?? 0)
      const svc = (await c.query(`select name from public.services where id = $1`, [s.service_id])).rows[0]?.name ?? 'Walk'
      return {
        kind: 'mine',
        id: shiftId,
        state: String(s.state),
        serviceName: svc,
        start,
        durationMin: Number(s.duration_min),
        walkerMinutes: Number(s.walker_minutes),
        claimedAt,
        claimSource: (s.claim_source as string) ?? null,
        lockedPayCents: pay,
        lockedRateCentsPerHr: rate,
        breakdown: payBreakdown({ rateCentsPerHr: rate, payCents: pay, walkerMinutes: Number(s.walker_minutes), start, at: claimedAt ?? now, cfg }),
        address: mine.data.address,
        walk: {
          arrivedAt: isoOrNull(s.arrived_at),
          walkStartedAt: isoOrNull(s.walk_started_at),
          halfwayDueAt: isoOrNull(s.halfway_due_at),
          halfwayDoneAt: isoOrNull(s.halfway_done_at),
          returnedAt: isoOrNull(s.returned_at),
          routeChosen: Boolean(s.route_option_id) || Boolean(s.own_route),
        },
        ownerFirstName: mine.data.owner?.first_name ?? null,
        accessMethod: mine.data.access_method,
        accessNotes: mine.data.access_notes,
        dogs: mine.data.dogs.map((d) => ({
          id: String(d.id),
          name: String(d.name),
          breed: (d.breed as string) ?? null,
          sizeClass: (d.size_class as SizeClass) ?? null,
          biteHistory: Boolean(d.bite_history),
          reactiveTo: (d.reactive_to as string[]) ?? [],
          leashBehavior: (d.leash_behavior as string) ?? null,
          goodWithKids: (d.good_with_kids as 'yes' | 'no' | 'unsure') ?? null,
          specialInstructions: (d.special_instructions as string) ?? null,
          medications: (d.medications as string) ?? null,
        })),
        release: s.state === 'claimed' ? releaseQuote(start, now, await inHold(shiftId), cfg) : null,
      }
    }
    if (mine.code === 'ACCESS_WINDOW_CLOSED') return { kind: 'past', id: shiftId }
    const open = (await readBoard(c, cfg, now)).find((r) => r.id === shiftId)
    if (!open) return null
    return {
      kind: 'open',
      shift: open,
      breakdown: payBreakdown({ rateCentsPerHr: open.rateCentsPerHr, payCents: open.payCents, walkerMinutes: open.walkerMinutes, start: open.start, at: now, cfg }),
    }
  })
}
