/** All money is integer cents. Round once, at the end, half up (A2). */

export function assertCents(n: number): number {
  if (!Number.isInteger(n)) throw new Error(`not integer cents: ${n}`)
  return n
}

export function sum(...xs: number[]): number {
  return xs.reduce((a, b) => a + assertCents(b), 0)
}

/** Integer division a / b rounded half up (away from zero for negatives). b must be positive. */
export function divHalfUp(a: number, b: number): number {
  if (b <= 0) throw new Error('divisor must be positive')
  if (a < 0) return -divHalfUp(-a, b)
  return Math.floor((2 * a + b) / (2 * b))
}

const SCALE = 10_000

/** cents * pct / 100, half up. pct may carry up to 4 decimals. */
export function percentHalfUp(cents: number, pct: number): number {
  assertCents(cents)
  return divHalfUp(cents * Math.round(pct * SCALE), 100 * SCALE)
}

/** cents * pct / 100, rounded down. */
export function percentFloor(cents: number, pct: number): number {
  assertCents(cents)
  return Math.floor((cents * Math.round(pct * SCALE)) / (100 * SCALE))
}

/** Voice rule: dollar sign always, cents only when not whole. $25, $12.50, -$3.50 */
export function formatCents(cents: number, opts: { alwaysCents?: boolean } = {}): string {
  assertCents(cents)
  const neg = cents < 0
  const abs = Math.abs(cents)
  const dollars = Math.floor(abs / 100).toLocaleString('en-US')
  const rem = abs % 100
  const s = rem === 0 && !opts.alwaysCents ? `$${dollars}` : `$${dollars}.${String(rem).padStart(2, '0')}`
  return neg ? `-${s}` : s
}

/** $24/hr or $28.50/hr */
export function formatRate(centsPerHr: number): string {
  return `${formatCents(centsPerHr)}/hr`
}
