/** Shapes shared by the admin server actions and their forms. Kept out of 'use server' files, which export only functions. */
export type FieldErrors = Record<string, string>

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; fields?: FieldErrors }

export const fail = (message: string, fields?: FieldErrors): ActionResult<never> => ({ ok: false, message, ...(fields ? { fields } : {}) })

/** zod issues to one message per field (first issue wins). */
export function issuesToFields(issues: readonly { path: readonly PropertyKey[]; message: string }[], prefix = 0): FieldErrors {
  const out: FieldErrors = {}
  for (const i of issues) {
    const k = i.path.slice(prefix).map(String).join('.') || 'form'
    out[k] ??= i.message
  }
  return out
}

/** "25", "25.5" or "$25.50" to cents; null when it is not an amount. */
export function dollarsToCents(v: string): number | null {
  const s = String(v ?? '').trim().replace(/^\$/, '').replace(/,/g, '')
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null
  const neg = s.startsWith('-')
  const [whole, frac = ''] = s.replace('-', '').split('.')
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
  return neg ? -cents : cents
}

/** Cents to an input value: 2500 to "25.00". */
export const centsToDollars = (c: number) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`
