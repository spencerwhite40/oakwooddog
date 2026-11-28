import 'server-only'
import type { Config, ServiceCode } from '@opc/config'
import { checkPromotion, ErrorCode, err, normalizePromoCode, ok, quoteVisit, type PromotionRule, type Quote, type Result, type Tier } from '@opc/core'
import { withService, type Tx } from '@/lib/db'

/**
 * Quote helpers backed by what admin manages (WP-2.10): the holiday list and promotions. Booking and plan
 * checkout call `quoteForHousehold` so every quote uses the same quoteVisit with the live holidays and
 * promotion rules; the public calculator keeps using lib/quote.ts.
 */

export type PromotionRow = {
  id: string
  code: string
  name: string
  kind: 'percent' | 'amount_cents'
  value: number
  service_codes: ServiceCode[]
  tiers: Tier[]
  starts_at: Date | null
  ends_at: Date | null
  max_redemptions: number | null
  redeemed_count: number
  new_customers_only: boolean
  active: boolean
  created_at?: Date
}

export const PROMOTION_SELECT = `
  select p.id, p.code, p.name, p.kind::text as kind, p.value,
    coalesce((select array_agg(s.code order by s.code) from public.services s where s.id = any (p.service_ids)), '{}') as service_codes,
    p.tiers, p.starts_at, p.ends_at, p.max_redemptions, p.redeemed_count, p.new_customers_only, p.active, p.created_at
  from public.promotions p`

export function toRule(r: PromotionRow): PromotionRule {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    kind: r.kind,
    value: r.value,
    services: r.service_codes ?? [],
    tiers: (r.tiers ?? []) as Tier[],
    startsAt: r.starts_at ? new Date(r.starts_at) : null,
    endsAt: r.ends_at ? new Date(r.ends_at) : null,
    maxRedemptions: r.max_redemptions,
    redeemedCount: r.redeemed_count,
    newCustomersOnly: r.new_customers_only,
    active: r.active,
  }
}

/** Holiday dates (YYYY-MM-DD). The table is readable by everyone. */
export async function loadHolidays(c: Tx): Promise<string[]> {
  return (await c.query(`select date::text as d from public.holidays order by date`)).rows.map((r) => r.d as string)
}

/**
 * One promotion by code. Promotions are admin-only under row-level security so owners cannot list codes;
 * this trusted lookup reads the single row a customer typed, on its own service connection.
 */
export async function findPromotion(code: string): Promise<PromotionRule | null> {
  const c = normalizePromoCode(code)
  if (!c || c.length > 40) return null
  const row = await withService(async (t) => (await t.query(`${PROMOTION_SELECT} where p.code = $1`, [c])).rows[0] as PromotionRow | undefined)
  return row ? toRule(row) : null
}

export type HouseholdQuoteInput = {
  householdId: string
  service: ServiceCode
  tier: Tier
  dogCount: number
  start: Date
  promoCode?: string | null
  now?: Date
  forPlan?: boolean
}
export type HouseholdQuote = {
  quote: Quote
  promotion: { id: string; code: string; name: string } | null
  /** Why a typed code did not apply, in owner words. */
  promotionError: string | null
}

/**
 * E1 for a real household: its distance from Oakwood, the live holiday list and an optional promotion code.
 * `c` is the caller's own transaction (an owner under row-level security, or admin).
 */
export async function quoteForHousehold(c: Tx, input: HouseholdQuoteInput, cfg: Config): Promise<Result<HouseholdQuote>> {
  const now = input.now ?? new Date()
  const h = (
    await c.query(`select distance_miles_from_oakwood as d, (select count(*)::int from public.orders o where o.household_id = h.id and o.status in ('paid', 'partially_refunded', 'refunded')) as paid from public.households h where h.id = $1`, [
      input.householdId,
    ])
  ).rows[0]
  if (!h) return err(ErrorCode.NOT_FOUND, 'Household not found')
  const holidays = await loadHolidays(c)
  let promotion: HouseholdQuote['promotion'] = null
  let promotionError: string | null = null
  let discount = null
  if (input.promoCode?.trim()) {
    const rule = await findPromotion(input.promoCode)
    if (!rule) promotionError = 'We do not know that code.'
    else {
      const p = checkPromotion(rule, { service: input.service, tier: input.tier, now, isNewCustomer: h.paid === 0 })
      if (p.ok) {
        discount = p.data
        promotion = { id: rule.id, code: rule.code, name: rule.name }
      } else promotionError = p.message
    }
  }
  const q = quoteVisit(
    {
      service: input.service,
      tier: input.tier,
      dogCount: input.dogCount,
      start: input.start,
      now,
      distanceMiles: h.d == null ? 0 : Number(h.d),
      holidays,
      promotion: discount,
      forPlan: input.forPlan,
    },
    cfg,
  )
  if (!q.ok) return q
  return ok({ quote: q.data, promotion, promotionError })
}

/**
 * Count one redemption when an order using the promotion is paid. Atomic against the cap: returns false when
 * the code was used up in the meantime. Runs on a service connection because promotions are admin-only.
 */
export async function redeemPromotion(promotionId: string): Promise<boolean> {
  return withService(
    async (c) =>
      (
        await c.query(
          `update public.promotions set redeemed_count = redeemed_count + 1
           where id = $1 and active and (max_redemptions is null or redeemed_count < max_redemptions) returning id`,
          [promotionId],
        )
      ).rowCount === 1,
  )
}
