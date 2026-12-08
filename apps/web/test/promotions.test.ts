import { beforeAll, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.1.2' }),
}))
class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { db, withUser } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { getConfig } = await import('@/lib/config')
const { savePromotion, endPromotion } = await import('@/server/adminPromotions')
const { quoteForHousehold, redeemPromotion } = await import('@/server/adminQuote')
const { seedAdmin } = await import('@opc/db')
const { zonedToUtc } = await import('@opc/core')

const as = (uid: string | null) => {
  jar.clear()
  if (uid) jar.set(DEV_COOKIE, signDev(uid))
}
const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p
    return null
  } catch (e) {
    if (e instanceof Redirect) return e.to
    throw e
  }
}

let adminId: string
let ownerId: string
let householdId: string
let veteranId: string
let veteranHousehold: string

const owner = async (email: string) => {
  const id = (await db().query(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"Sam"}') returning id`, [email])).rows[0].id as string
  const hh = (await db().query(`update public.households set distance_miles_from_oakwood = 0.4 where owner_id = $1 returning id`, [id])).rows[0].id as string
  return [id, hh] as const
}

beforeAll(async () => {
  ;[ownerId, householdId] = await owner('promo-owner@example.test')
  ;[veteranId, veteranHousehold] = await owner('promo-veteran@example.test')
  await db().query(`insert into public.orders (household_id, kind, amount_cents, card_cents, status) values ($1, 'one_off', 2800, 2800, 'paid')`, [veteranHousehold])
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'promo-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
})

const form = (over: Record<string, unknown> = {}) => ({
  code: 'winter20',
  name: 'Winter 20 percent',
  kind: 'percent' as const,
  value: '20',
  services: [] as ('walk30' | 'walk60' | 'checkin15')[],
  tiers: [] as ('one_off' | 'recurring')[],
  startsAt: '2026-12-01T00:00',
  endsAt: '2027-01-01T00:00',
  maxRedemptions: '',
  newCustomersOnly: false,
  ...over,
})

const quote = async (uid: string, hh: string, code: string | null, now: Date, service: 'walk30' | 'walk60' = 'walk30') => {
  const cfg = await getConfig()
  const r = await withUser(uid, (c) => quoteForHousehold(c, { householdId: hh, service, tier: 'one_off', dogCount: 1, start: new Date(now.getTime() + 3 * 86_400_000), now, promoCode: code }, cfg))
  if (!r.ok) throw new Error(r.message)
  return r.data
}

describe('promotions (WP-2.10, D-19)', () => {
  let promoId: string

  it('refuses non-admins', async () => {
    as(ownerId)
    expect(await redirectOf(savePromotion(form()))).toBe('/app')
    expect((await db().query(`select count(*)::int n from public.promotions`)).rows[0].n).toBe(0)
    // Owners cannot read or write promotions directly either.
    expect((await withUser(ownerId, (c) => c.query(`select * from public.promotions`))).rowCount).toBe(0)
  })

  it('an admin creates a promotion, saved with the code upper case, and it is audited', async () => {
    as(adminId)
    const r = await savePromotion(form())
    expect(r.ok).toBe(true)
    promoId = r.ok ? r.data!.id : ''
    const row = (await db().query(`select code, kind, value, starts_at, ends_at from public.promotions where id = $1`, [promoId])).rows[0]
    expect(row).toMatchObject({ code: 'WINTER20', kind: 'percent', value: 20 })
    expect(new Date(row.ends_at).toISOString()).toBe(zonedToUtc('2027-01-01', '00:00').toISOString())
    const audit = (await db().query(`select actor_id, action, after from public.audit_log where entity = 'promotion' and entity_id = $1`, [promoId])).rows
    expect(audit).toEqual([expect.objectContaining({ actor_id: adminId, action: 'promotion_create', after: expect.objectContaining({ code: 'WINTER20', value: 20 }) })])
  })

  it('lowers the quote while running and expires at its end date', async () => {
    const during = zonedToUtc('2026-12-15', '09:00')
    const full = await quote(ownerId, householdId, null, during)
    const off = await quote(ownerId, householdId, 'Winter20', during)
    expect(full.quote.customerPriceCents).toBe(3000)
    expect(off.quote.promotionCents).toBe(600)
    expect(off.quote.customerPriceCents).toBe(2400)
    expect(off.promotion).toMatchObject({ id: promoId, code: 'WINTER20' })
    const after = await quote(ownerId, householdId, 'WINTER20', zonedToUtc('2027-01-01', '00:00'))
    expect(after.quote.customerPriceCents).toBe(3000)
    expect(after.promotion).toBeNull()
    expect(after.promotionError).toBe('This code has ended.')
    const before = await quote(ownerId, householdId, 'WINTER20', zonedToUtc('2026-11-30', '23:59'))
    expect(before.promotionError).toBe('This code is not active yet.')
    expect((await quote(ownerId, householdId, 'NOPE', during)).promotionError).toBe('We do not know that code.')
  })

  it('never lowers surcharges', async () => {
    const now = zonedToUtc('2026-12-15', '09:00')
    const cfg = await getConfig()
    const sameDay = await withUser(ownerId, (c) =>
      quoteForHousehold(c, { householdId, service: 'walk30', tier: 'one_off', dogCount: 1, start: new Date(now.getTime() + 3 * 3600_000), now, promoCode: 'WINTER20' }, cfg),
    )
    expect(sameDay.ok && sameDay.data.quote).toMatchObject({ promotionCents: 600, sameDayCents: 1000, customerPriceCents: 3000 - 600 + 1000 })
  })

  it('edits: service limits, an amount, new-customers-only and a cap', async () => {
    as(adminId)
    const r = await savePromotion(form({ id: promoId, kind: 'amount_cents', value: '5', services: ['walk60'], newCustomersOnly: true, maxRedemptions: '1' }))
    expect(r.ok).toBe(true)
    const during = zonedToUtc('2026-12-15', '09:00')
    expect((await quote(ownerId, householdId, 'WINTER20', during, 'walk30')).promotionError).toBe('This code does not cover this service.')
    const walk60 = await quote(ownerId, householdId, 'WINTER20', during, 'walk60')
    expect(walk60.quote).toMatchObject({ promotionCents: 500, customerPriceCents: 4000 })
    expect((await quote(veteranId, veteranHousehold, 'WINTER20', during, 'walk60')).promotionError).toBe('This code is for new customers.')
    expect(await redeemPromotion(promoId)).toBe(true)
    expect(await redeemPromotion(promoId)).toBe(false)
    expect((await quote(ownerId, householdId, 'WINTER20', during, 'walk60')).promotionError).toBe('This code has been fully used.')
    const audit = (await db().query(`select action, before, after from public.audit_log where entity = 'promotion' and entity_id = $1 order by id`, [promoId])).rows
    expect(audit.map((a) => a.action)).toEqual(['promotion_create', 'promotion_update'])
    expect(audit[1].before).toMatchObject({ kind: 'percent', value: 20 })
    expect(audit[1].after).toMatchObject({ kind: 'amount_cents', value: 500, services: ['walk60'], new_customers_only: true })
  })

  it('validates the form and refuses a duplicate code', async () => {
    as(adminId)
    expect(await savePromotion(form({ value: '150' }))).toMatchObject({ ok: false, fields: { value: 'Enter a whole percent from 1 to 100' } })
    expect(await savePromotion(form({ endsAt: '2026-11-01T00:00' }))).toMatchObject({ ok: false, fields: { endsAt: 'The end must be after the start' } })
    expect(await savePromotion(form({ code: 'x' }))).toMatchObject({ ok: false, fields: { code: expect.any(String) } })
    expect(await savePromotion(form())).toMatchObject({ ok: false, fields: { code: 'That code is already used' } })
  })

  it('ending a promotion stops it at once and is audited', async () => {
    as(ownerId)
    expect(await redirectOf(endPromotion(promoId))).toBe('/app')
    as(adminId)
    const r = await savePromotion(form({ code: 'SPRING10', value: '10', startsAt: '', endsAt: '' }))
    const id = r.ok ? r.data!.id : ''
    const now = new Date()
    expect((await quote(ownerId, householdId, 'SPRING10', now)).quote.promotionCents).toBe(300)
    expect(await endPromotion(id, 'Ran its course')).toEqual({ ok: true })
    expect((await quote(ownerId, householdId, 'SPRING10', new Date())).promotionError).toBe('This code has ended.')
    const audit = (await db().query(`select action, reason, after from public.audit_log where entity = 'promotion' and entity_id = $1 order by id`, [id])).rows
    expect(audit.at(-1)).toMatchObject({ action: 'promotion_end', reason: 'Ran its course', after: expect.objectContaining({ active: false }) })
  })
})
