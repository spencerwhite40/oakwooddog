import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.1.1' }),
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
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
process.env.DEV_AUTH = '1'

const { db, withUser } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { getConfig, clearConfigCache } = await import('@/lib/config')
const { weeklyQuote } = await import('@/lib/quote')
const { faqs } = await import('@/content/faq')
const { saveConfigSection, saveHoliday, removeHoliday } = await import('@/server/adminPricing')
const { describeSection } = await import('@/server/adminConfigForm')
const { quoteForHousehold } = await import('@/server/adminQuote')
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
const audits = async (entity: string, id: string) =>
  (await db().query(`select actor_id, action, before, after, reason from public.audit_log where entity = $1 and entity_id = $2 order by id`, [entity, id])).rows

let adminId: string
let ownerId: string
let householdId: string
let savedConfig: { key: string; value: unknown }[] = []

beforeAll(async () => {
  // Test files share one database; put the config back afterwards so other files see the defaults.
  savedConfig = (await db().query(`select key, value from public.config`)).rows
  ownerId = (await db().query(`insert into auth.users (email, raw_user_meta_data) values ('price-owner@example.test', '{"first_name":"Pat"}') returning id`)).rows[0].id
  householdId = (await db().query(`update public.households set distance_miles_from_oakwood = 0.5, in_service_area = true where owner_id = $1 returning id`, [ownerId])).rows[0].id
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'price-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
})
beforeEach(() => clearConfigCache())
afterAll(async () => {
  await db().query(`delete from public.config`)
  for (const r of savedConfig) await db().query(`insert into public.config (key, value) values ($1, $2)`, [r.key, JSON.stringify(r.value)])
  clearConfigCache()
})

const prices = async () => {
  const cfg = await getConfig()
  return Object.fromEntries(describeSection(cfg, 'prices').fields.map((f) => [f.path, f.value]))
}

describe('admin pricing editor (WP-2.10)', () => {
  it('refuses non-admins and changes nothing', async () => {
    as(ownerId)
    expect(await redirectOf(saveConfigSection('prices', { 'walk30.oneOff': '1.00' }))).toBe('/app')
    as(null)
    expect(await redirectOf(saveConfigSection('prices', { 'walk30.oneOff': '1.00' }))).toBe('/admin/signin')
    expect((await getConfig()).prices.walk30.oneOff).toBe(3000)
    // Row-level security also stops a direct write by an owner.
    await expect(withUser(ownerId, (c) => c.query(`update public.config set value = '{}' where key = 'prices'`)).then((r) => r.rowCount)).resolves.toBe(0)
  })

  it('a changed price changes the next quote and the public pricing numbers', async () => {
    as(adminId)
    const before = await prices()
    expect(before['walk30.oneOff']).toBe('30.00')
    expect(await saveConfigSection('prices', { ...before, 'walk30.oneOff': '31.50' }, 'Winter prices')).toEqual({ ok: true })
    clearConfigCache()
    const cfg = await getConfig()
    expect(cfg.prices.walk30.oneOff).toBe(3150)
    // The next real quote.
    const start = new Date(Date.now() + 5 * 86_400_000)
    const q = await withUser(ownerId, (c) => quoteForHousehold(c, { householdId, service: 'walk30', tier: 'one_off', dogCount: 1, start }, cfg))
    expect(q.ok && q.data.quote.customerPriceCents).toBe(3150)
    // The public calculator and the FAQ read the same config.
    const w = weeklyQuote({ service: 'walk30', visitsPerWeek: 1, dogs: 1 }, cfg)
    expect('oneOffVisit' in w && w.oneOffVisit.customerPriceCents).toBe(3150)
    expect(faqs(cfg).length).toBeGreaterThan(0)
  })

  it('audits every change with the old and new values', async () => {
    const rows = await audits('config', 'prices')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor_id: adminId, action: 'config_update', reason: 'Winter prices' })
    expect(rows[0].before.walk30.oneOff).toBe(3000)
    expect(rows[0].after.walk30.oneOff).toBe(3150)
    // Saving the same values again writes nothing.
    as(adminId)
    expect(await saveConfigSection('prices', await prices())).toEqual({ ok: true })
    expect(await audits('config', 'prices')).toHaveLength(1)
  })

  it('validates with the config schema and saves nothing that fails', async () => {
    as(adminId)
    const bad = await saveConfigSection('prices', { 'walk30.oneOff': 'free' })
    expect(bad).toMatchObject({ ok: false, fields: { 'walk30.oneOff': 'Enter an amount like 25 or 25.50' } })
    const tooMany = await saveConfigSection('prices', { 'walk30.maxDogs': '9' })
    expect(tooMany.ok).toBe(false)
    expect(!tooMany.ok && tooMany.fields?.['walk30.maxDogs']).toBeTruthy()
    // Cross-section rule: the band minimum may not pass the maximum.
    const band = await saveConfigSection('pay', { bandMinCentsPerHr: '40.00' })
    expect(band).toMatchObject({ ok: false })
    expect(await saveConfigSection('timezone', {})).toMatchObject({ ok: false })
    clearConfigCache()
    expect((await getConfig()).pay.bandMinCentsPerHr).toBe(2000)
    expect(await audits('config', 'pay')).toHaveLength(0)
  })

  it('edits surcharges and other config values', async () => {
    as(adminId)
    expect(await saveConfigSection('surcharges', { sameDayCents: '12', holidayCents: '20.00' })).toEqual({ ok: true })
    expect(await saveConfigSection('credits', { adminGrantConfirmAboveCents: '150', expires: 'false' })).toEqual({ ok: true })
    clearConfigCache()
    const cfg = await getConfig()
    expect(cfg.surcharges).toMatchObject({ sameDayCents: 1200, holidayCents: 2000, outOfAreaCents: 500 })
    expect(cfg.credits.adminGrantConfirmAboveCents).toBe(15000)
    expect((await audits('config', 'surcharges'))[0].after.sameDayCents).toBe(1200)
  })

  it('a holiday adds the holiday surcharge to the next quote, and removing it takes it off', async () => {
    as(adminId)
    expect(await saveHoliday('2027-01-01', "New Year's Day")).toEqual({ ok: true })
    clearConfigCache()
    const cfg = await getConfig()
    const start = zonedToUtc('2027-01-01', '10:00')
    const now = zonedToUtc('2026-12-20', '10:00')
    const quote = () => withUser(ownerId, (c) => quoteForHousehold(c, { householdId, service: 'walk60', tier: 'one_off', dogCount: 1, start, now }, cfg))
    const q = await quote()
    expect(q.ok && q.data.quote.holidayCents).toBe(2000)
    expect(await removeHoliday('2027-01-01')).toEqual({ ok: true })
    const q2 = await quote()
    expect(q2.ok && q2.data.quote.holidayCents).toBe(0)
    expect((await audits('holiday', '2027-01-01')).map((r) => r.action)).toEqual(['holiday_save', 'holiday_remove'])
    as(ownerId)
    expect(await redirectOf(saveHoliday('2027-07-04', 'Independence Day'))).toBe('/app')
  })
})
