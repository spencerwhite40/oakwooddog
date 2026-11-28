import type { Config, SizeClass } from '@opc/config'

export type PayDog = { sizeClass: SizeClass; /** average stars of the last 5 ratings, null if unrated */ avgStars: number | null }

export type PayShift = {
  start: Date
  durationMin: number
  customerPriceCents: number
  dogs: PayDog[]
  distanceMiles: number
}

export type PayReason =
  | { kind: 'ramp'; hoursOut: number; cents: number }
  | { kind: 'modifier'; score: number; cents: number; parts: { R: number; C: number; Z: number; D: number } }
  | { kind: 'band_clamp'; from: number; to: number }
  | { kind: 'take_floor_applied'; from: number; to: number }

export type PostedPay = {
  rateCentsPerHr: number
  payCents: number
  takeCents: number
  takePerHrCents: number
  walkerMinutes: number
  takeFloorApplied: boolean
  reasons: PayReason[]
}

/** Pick the ramp entry with the smallest hoursOut that is still >= hoursOut. Beyond the first entry, the first entry applies. */
export function rampRate(ramp: Config['pay']['ramp'], hoursOut: number): number {
  let chosen = ramp[0]!.cents
  for (const e of ramp) {
    if (e.hoursOut >= hoursOut) chosen = e.cents
  }
  return chosen
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

export function modifierScore(shift: Pick<PayShift, 'dogs' | 'distanceMiles'>, cfg: Config) {
  const w = cfg.pay.modifierWeights
  const R = shift.dogs.reduce(
    (m, d) => Math.max(m, d.avgStars == null ? cfg.pay.unratedDogScore : clamp((5 - d.avgStars) / 4, 0, 1)),
    0,
  )
  const C = clamp(shift.dogs.length - 1, 0, 1)
  const Z = shift.dogs.reduce((m, d) => Math.max(m, cfg.pay.sizeScore[d.sizeClass]), 0)
  const D = clamp(shift.distanceMiles / 4, 0, 1)
  const M = w.dogRating * R + w.dogCount * C + w.dogSize * Z + w.distance * D
  return { M: clamp(M, 0, 1), R, C, Z, D }
}

/** Integer pay for a rate over T walker minutes: floor((rate*T + 30) / 60). */
export function payFor(rateCentsPerHr: number, walkerMinutes: number): number {
  return Math.floor((rateCentsPerHr * walkerMinutes + 30) / 60)
}

/** Highest rate that still leaves at least `floorPerHr` of take per walker hour. */
export function maxRateKeepingTake(priceCents: number, walkerMinutes: number, floorPerHr: number): number {
  const minTake = Math.ceil((floorPerHr * walkerMinutes) / 60)
  const maxPay = priceCents - minTake
  if (maxPay < 0) return 0
  // largest rate with floor((rate*T+30)/60) <= maxPay
  return Math.max(0, Math.floor(((maxPay + 1) * 60 - 31) / walkerMinutes))
}

/** E3. Posted pay for an open shift. Pure and deterministic. */
export function postedPay(shift: PayShift, now: Date, cfg: Config): PostedPay {
  const T = shift.durationMin + cfg.pay.bufferMinutes
  const hoursOut = Math.max(0, (shift.start.getTime() - now.getTime()) / 3_600_000)
  const reasons: PayReason[] = []

  const base = rampRate(cfg.pay.ramp, hoursOut)
  reasons.push({ kind: 'ramp', hoursOut, cents: base })

  const m = modifierScore(shift, cfg)
  const mod = Math.round(m.M * cfg.pay.modifierMaxCentsPerHr)
  reasons.push({ kind: 'modifier', score: m.M, cents: mod, parts: { R: m.R, C: m.C, Z: m.Z, D: m.D } })

  let rate = base + mod
  const clamped = clamp(rate, cfg.pay.bandMinCentsPerHr, cfg.pay.bandMaxCentsPerHr)
  if (clamped !== rate) reasons.push({ kind: 'band_clamp', from: rate, to: clamped })
  rate = clamped

  let takeFloorApplied = false
  const takePerHr = (r: number) => ((shift.customerPriceCents - payFor(r, T)) * 60) / T
  if (takePerHr(rate) < cfg.pay.hardTakeFloorCentsPerHr) {
    const lowered = maxRateKeepingTake(shift.customerPriceCents, T, cfg.pay.hardTakeFloorCentsPerHr)
    if (lowered < rate) {
      reasons.push({ kind: 'take_floor_applied', from: rate, to: lowered })
      rate = lowered
      takeFloorApplied = true
    }
  }

  const payCents = payFor(rate, T)
  const takeCents = shift.customerPriceCents - payCents
  return {
    rateCentsPerHr: rate,
    payCents,
    takeCents,
    takePerHrCents: Math.round((takeCents * 60) / T),
    walkerMinutes: T,
    takeFloorApplied,
    reasons,
  }
}

/** E4. Posted pay never decreases for an unchanged shift. */
export function monotonicPay(
  previous: { rateCentsPerHr: number; payCents: number } | null,
  computed: PostedPay,
): { rateCentsPerHr: number; payCents: number } {
  if (!previous) return { rateCentsPerHr: computed.rateCentsPerHr, payCents: computed.payCents }
  return {
    rateCentsPerHr: Math.max(previous.rateCentsPerHr, computed.rateCentsPerHr),
    payCents: Math.max(previous.payCents, computed.payCents),
  }
}
