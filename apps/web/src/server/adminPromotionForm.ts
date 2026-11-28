import { z } from 'zod'
import { serviceCodes, type ServiceCode } from '@opc/config'
import { localDate, localTime, normalizePromoCode, zonedToUtc, type Tier } from '@opc/core'
import { dollarsToCents } from './adminTypes'
import type { PromotionRow } from './adminQuote'

/** D-19 form values as the browser sends them. Dates are local Oakwood times ("2026-12-01T09:00"). */
export type PromotionFormValues = {
  id?: string
  code: string
  name: string
  kind: 'percent' | 'amount_cents'
  value: string
  services: ServiceCode[]
  tiers: Tier[]
  startsAt: string
  endsAt: string
  maxRedemptions: string
  newCustomersOnly: boolean
}

const localDateTime = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v), 'Pick a date and time')
const toUtc = (v: string) => (v ? zonedToUtc(v.slice(0, 10), v.slice(11, 16)) : null)

export const promotionForm = z
  .object({
    id: z.string().uuid().optional(),
    code: z
      .string()
      .transform(normalizePromoCode)
      .pipe(z.string().regex(/^[A-Z0-9_-]{3,32}$/, 'Use 3 to 32 letters, numbers, dashes or underscores')),
    name: z.string().trim().min(2, 'Name the promotion').max(80),
    kind: z.enum(['percent', 'amount_cents']),
    value: z.string(),
    services: z.array(z.enum(serviceCodes)).max(serviceCodes.length).default([]),
    tiers: z.array(z.enum(['one_off', 'recurring'])).max(2).default([]),
    startsAt: localDateTime,
    endsAt: localDateTime,
    maxRedemptions: z
      .string()
      .trim()
      .refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1), 'Enter a whole number, or leave blank for no cap'),
    newCustomersOnly: z.boolean().default(false),
  })
  .transform((v, ctx) => {
    let value: number
    if (v.kind === 'percent') {
      value = Number(v.value)
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter a whole percent from 1 to 100' })
        return z.NEVER
      }
    } else {
      const c = dollarsToCents(v.value)
      if (c === null || c < 1) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter an amount like 5 or 5.50' })
        return z.NEVER
      }
      value = c
    }
    const startsAt = toUtc(v.startsAt)
    const endsAt = toUtc(v.endsAt)
    if (startsAt && endsAt && endsAt <= startsAt) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'The end must be after the start' })
      return z.NEVER
    }
    return {
      id: v.id,
      code: v.code,
      name: v.name,
      kind: v.kind,
      value,
      services: [...new Set(v.services)].sort(),
      tiers: [...new Set(v.tiers)].sort(),
      startsAt,
      endsAt,
      maxRedemptions: v.maxRedemptions ? Number(v.maxRedemptions) : null,
      newCustomersOnly: v.newCustomersOnly,
    }
  })
export type PromotionInput = z.output<typeof promotionForm>

const local = (d: Date | null) => (d ? `${localDate(d)}T${localTime(d)}` : '')

/** A saved row back to form values. */
export function rowToForm(r: PromotionRow): PromotionFormValues {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    kind: r.kind,
    value: r.kind === 'percent' ? String(r.value) : (r.value / 100).toFixed(2),
    services: r.service_codes,
    tiers: r.tiers,
    startsAt: local(r.starts_at ? new Date(r.starts_at) : null),
    endsAt: local(r.ends_at ? new Date(r.ends_at) : null),
    maxRedemptions: r.max_redemptions == null ? '' : String(r.max_redemptions),
    newCustomersOnly: r.new_customers_only,
  }
}

/** The audited shape of a promotion: what admin set, without counters. */
export const auditShape = (r: PromotionRow) => ({
  code: r.code,
  name: r.name,
  kind: r.kind,
  value: r.value,
  services: r.service_codes,
  tiers: r.tiers,
  starts_at: r.starts_at,
  ends_at: r.ends_at,
  max_redemptions: r.max_redemptions,
  new_customers_only: r.new_customers_only,
  active: r.active,
})
