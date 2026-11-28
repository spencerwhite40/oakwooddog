'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { rpc, withUser, type Tx } from '@/lib/db'
import { loadCandidates } from '@/lib/walkerJobs'
import { boostPreview, INELIGIBLE_WORDS, offerIneligibility, visitForShift } from './adminSchedule'
import { dollarsToCents, fail, issuesToFields, type ActionResult } from './adminTypes'

const reason = z.string().trim().min(3, 'Give a reason, in a few words').max(300)

const boostInput = z.object({
  shiftId: z.string().uuid(),
  rate: z.string().trim().min(1, 'Enter the new hourly rate'),
  reason,
  confirmLowTake: z.boolean().optional(),
})
export type BoostInput = z.input<typeof boostInput>
export type BoostData = { rateCentsPerHr: number; payCents: number; takePerHrCents: number; aboveBand: boolean; notified: number }

/** A rollback that carries a message back out of the transaction. */
class Refused extends Error {
  constructor(public result: ActionResult<never>) {
    super('refused')
  }
}

async function applyBoost(
  c: Tx,
  shiftId: string,
  rate: number,
  why: string,
  confirmLowTake: boolean,
  floor: number,
): Promise<BoostData> {
  const s = (await c.query(`select walker_minutes, public.shift_price_cents(id) as customer_price_cents from public.shifts where id = $1`, [shiftId])).rows[0]
  if (!s) throw new Refused(fail('Walk not found.'))
  const after = boostPreview(rate, s.walker_minutes, s.customer_price_cents)
  if (after.takePerHrCents < floor && !confirmLowTake) {
    throw new Refused(fail('This leaves less take per hour than the floor. Tick the box to go ahead.', { confirmLowTake: 'Confirm the low take' }))
  }
  const r = await rpc<{ rate_cents_per_hr: number; pay_cents: number; take_per_hr_cents: number; above_band: boolean; notified: number }>(c, 'admin_boost_pay', [shiftId, rate, why])
  if (!r.ok) throw new Refused(fail(r.message, r.code === 'NOT_A_BOOST' ? { rate: r.message } : r.code === 'REASON_REQUIRED' ? { reason: r.message } : undefined))
  return { rateCentsPerHr: r.data.rate_cents_per_hr, payCents: r.data.pay_cents, takePerHrCents: r.data.take_per_hr_cents, aboveBand: r.data.above_band, notified: r.data.notified }
}

/** P-22 Apply boost. The new rate must pay more than the walk pays now; walkers who saved the walk are told. */
export async function boostPay(input: BoostInput): Promise<ActionResult<BoostData>> {
  const s = await requireAdmin()
  const v = boostInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const rate = dollarsToCents(v.data.rate)
  if (rate === null || rate < 100 || rate > 200_00) return fail('Check the highlighted fields.', { rate: 'Enter an hourly rate like 24 or 27.50' })
  const cfg = await getConfig()
  try {
    const data = await withUser(s.userId, (c) => applyBoost(c, v.data.shiftId, rate, v.data.reason, v.data.confirmLowTake ?? false, cfg.pay.hardTakeFloorCentsPerHr))
    revalidatePath('/admin/schedule')
    return { ok: true, data }
  } catch (e) {
    if (e instanceof Refused) return e.result
    throw e
  }
}

const offerInput = z.object({
  shiftId: z.string().uuid(),
  walkerId: z.string().uuid('Pick a walker'),
  reason,
  expiresMinutes: z.coerce.number().int().min(15).max(1440).default(120),
  boostRate: z.string().trim().max(20).optional(),
  boostReason: z.string().trim().max(300).optional(),
  confirmLowTake: z.boolean().optional(),
})
export type OfferInput = z.input<typeof offerInput>

/**
 * P-23 Send offer. Eligibility is checked again here, inside the same transaction as the send, with the
 * auto-book rules; an optional boost is applied first and rolls back with the offer if the offer is refused.
 * The walker accepts or declines in the walker app; nothing here assigns the walk.
 */
export async function sendOffer(input: OfferInput): Promise<ActionResult<{ offerId: string; expiresAt: string; boost: BoostData | null }>> {
  const s = await requireAdmin()
  const v = offerInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const d = v.data
  let boostRate: number | null = null
  if (d.boostRate) {
    boostRate = dollarsToCents(d.boostRate)
    if (boostRate === null || boostRate < 100 || boostRate > 200_00) return fail('Check the highlighted fields.', { boostRate: 'Enter an hourly rate like 24 or 27.50' })
    if (!d.boostReason || d.boostReason.length < 3) return fail('Check the highlighted fields.', { boostReason: 'Give a reason for the boost' })
  }
  const cfg = await getConfig()
  const now = new Date()
  try {
    const out = await withUser(s.userId, async (c) => {
      const sv = await visitForShift(c, d.shiftId)
      if (!sv) throw new Refused(fail(INELIGIBLE_WORDS.not_found))
      if (sv.state !== 'open') throw new Refused(fail(INELIGIBLE_WORDS.not_open))
      const { walkers, shiftsByWalker } = await loadCandidates(c, now, cfg, { walkerIds: [d.walkerId] })
      const w = walkers[0]
      if (!w) throw new Refused(fail('Pick a walker.', { walkerId: 'Pick a walker' }))
      const why = offerIneligibility(sv.visit, w, shiftsByWalker[w.id] ?? [], now, cfg)
      if (why) throw new Refused(fail(INELIGIBLE_WORDS[why], { walkerId: INELIGIBLE_WORDS[why] }))
      const boost = boostRate ? await applyBoost(c, d.shiftId, boostRate, d.boostReason!, d.confirmLowTake ?? false, cfg.pay.hardTakeFloorCentsPerHr) : null
      const r = await rpc<{ offer_id: string; expires_at: string }>(c, 'admin_send_offer', [d.shiftId, d.walkerId, d.reason, d.expiresMinutes])
      if (!r.ok) throw new Refused(fail(r.message, r.code === 'REASON_REQUIRED' ? { reason: r.message } : { walkerId: r.message }))
      return { offerId: r.data.offer_id, expiresAt: new Date(r.data.expires_at).toISOString(), boost }
    })
    revalidatePath('/admin/schedule')
    return { ok: true, data: out }
  } catch (e) {
    if (e instanceof Refused) return e.result
    throw e
  }
}
