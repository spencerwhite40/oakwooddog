/**
 * Walker-side pay helpers built on the E3 engine in pay.ts: the E4 recompute step, the G-12 breakdown,
 * and the "rising" hint on the board. Pure and deterministic.
 */
import type { Config } from '@opc/config'
import { payFor, postedPay, rampRate, type PayShift, type PostedPay } from './pay'
import { hoursUntil } from './time'

export type PayState = { rateCentsPerHr: number; payCents: number }

export type Recompute = {
  /** What to store as posted pay. */
  next: PayState & { takeFloorApplied: boolean }
  /** The engine's answer for this moment, before the monotonic rule. */
  computed: PostedPay
  /** True when the stored values differ from `previous` (or there were none). */
  changed: boolean
}

/**
 * E4 for one open shift. Posted pay never decreases for an unchanged shift (new = max(old, computed)) and
 * never rises above the band. `previous` is null for a new shift or one reset by a dog-count change.
 */
export function recomputePostedPay(previous: PayState | null, shift: PayShift, now: Date, cfg: Config): Recompute {
  const computed = postedPay(shift, now, cfg)
  let rate = computed.rateCentsPerHr
  if (previous) rate = Math.max(rate, previous.rateCentsPerHr)
  // The take floor wins over the band (E3 step 4); otherwise the band caps the carried-over rate.
  rate = Math.min(rate, computed.takeFloorApplied ? computed.rateCentsPerHr : cfg.pay.bandMaxCentsPerHr)
  const payCents = payFor(rate, computed.walkerMinutes)
  const next = { rateCentsPerHr: rate, payCents, takeFloorApplied: computed.takeFloorApplied }
  const changed = !previous || previous.rateCentsPerHr !== rate || previous.payCents !== payCents
  return { next, computed, changed }
}

export type PayBreakdown = {
  /** Ramp rate for how far out the shift was at `at` (claim time for locked pay). */
  baseRateCentsPerHr: number
  /** Everything above the ramp: dogs, size, distance, and rises carried while posted. */
  adjustCentsPerHr: number
  rateCentsPerHr: number
  walkerMinutes: number
  /** rate x minutes, rounded half up. */
  ratePayCents: number
  /** Pay actually locked or posted; differs from ratePayCents only by an admin override. */
  payCents: number
  overrideCents: number
}

/** G-12. Explains a posted or locked pay from its rate, without the customer price. */
export function payBreakdown(input: {
  rateCentsPerHr: number
  payCents: number
  walkerMinutes: number
  start: Date
  at: Date
  cfg: Config
}): PayBreakdown {
  const base = rampRate(input.cfg.pay.ramp, Math.max(0, hoursUntil(input.start, input.at)))
  const ratePay = payFor(input.rateCentsPerHr, input.walkerMinutes)
  return {
    baseRateCentsPerHr: base,
    adjustCentsPerHr: input.rateCentsPerHr - base,
    rateCentsPerHr: input.rateCentsPerHr,
    walkerMinutes: input.walkerMinutes,
    ratePayCents: ratePay,
    payCents: input.payCents,
    overrideCents: Math.max(0, input.payCents - ratePay),
  }
}

/** The posted rate will still go up: the ramp has a later step and the band has room. */
export function isPayRising(rateCentsPerHr: number, start: Date, now: Date, cfg: Config): boolean {
  const last = cfg.pay.ramp[cfg.pay.ramp.length - 1]!
  return rateCentsPerHr < cfg.pay.bandMaxCentsPerHr && hoursUntil(start, now) > last.hoursOut
}
