import { beforeAll, describe, expect, it, vi } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.1.1.4' }),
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

const { db, withUser, rpc } = await import('@/lib/db')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { grantCredit } = await import('@/server/adminCredit')
const { loadCreditScreen } = await import('@/server/adminCreditData')
const { seedAdmin } = await import('@opc/db')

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
const balance = async () => (await db().query(`select public.credit_balance($1) b`, [householdId])).rows[0].b as number
const audits = async () => (await db().query(`select actor_id, action, before, after, reason from public.audit_log where entity = 'household' and entity_id = $1 and action = 'grant_credit' order by id`, [householdId])).rows

let adminId: string
let ownerId: string
let householdId: string

beforeAll(async () => {
  ownerId = (await db().query(`insert into auth.users (email, raw_user_meta_data) values ('credit-owner@example.test', '{"first_name":"Alex"}') returning id`)).rows[0].id
  householdId = (await db().query(`select id from public.households where owner_id = $1`, [ownerId])).rows[0].id
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'credit-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
})

const grant = (over: Partial<Parameters<typeof grantCredit>[0]> = {}) =>
  grantCredit({ householdId, direction: 'add', amount: '20', reason: 'goodwill', note: 'Sorry about Tuesday', ...over })

describe('admin credit (WP-2.14, P-20)', () => {
  it('refuses non-admins, through the action and the SQL function', async () => {
    as(ownerId)
    expect(await redirectOf(grant())).toBe('/app')
    const r = await withUser(ownerId, (c) => rpc(c, 'admin_grant_credit', [householdId, 5000, 'goodwill', 'free money', null]))
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    // Nor can an owner call the system grant directly.
    await expect(withUser(ownerId, (c) => c.query(`select public.grant_credit($1, 5000, 'goodwill')`, [householdId]))).rejects.toThrow(/permission denied/)
    expect(await balance()).toBe(0)
  })

  it('grants credit with a reason: ledger row, audit row, credit_issued queued', async () => {
    as(adminId)
    expect(await grant()).toEqual({ ok: true, data: { balanceCents: 2000 } })
    const ledger = (await db().query(`select delta_cents, reason, note, created_by from public.credit_ledger where household_id = $1`, [householdId])).rows
    expect(ledger).toEqual([{ delta_cents: 2000, reason: 'goodwill', note: 'Sorry about Tuesday', created_by: adminId }])
    expect(await audits()).toEqual([
      expect.objectContaining({ actor_id: adminId, before: { balance_cents: 0 }, after: expect.objectContaining({ balance_cents: 2000, delta_cents: 2000, reason: 'goodwill' }), reason: 'Sorry about Tuesday' }),
    ])
    const out = (await db().query(`select data from public.notification_outbox where user_id = $1 and kind = 'credit_issued'`, [ownerId])).rows
    expect(out).toHaveLength(1)
    expect(out[0].data.amount_cents).toBe(2000)
  })

  it('needs a reason note', async () => {
    as(adminId)
    expect(await grant({ note: ' ' })).toMatchObject({ ok: false, fields: { note: 'Say why, in a few words' } })
    expect(await grant({ amount: 'lots' })).toMatchObject({ ok: false, fields: { amount: expect.any(String) } })
  })

  it('above $100 needs the amount typed to confirm', async () => {
    as(adminId)
    expect(await grant({ amount: '150' })).toMatchObject({ ok: false, fields: { confirm: 'Type 150.00 to confirm' } })
    expect(await grant({ amount: '150', confirm: '15.00' })).toMatchObject({ ok: false })
    expect(await balance()).toBe(2000)
    expect(await grant({ amount: '150', confirm: '150.00' })).toEqual({ ok: true, data: { balanceCents: 17000 } })
    // Exactly $100 needs no confirmation.
    expect(await grant({ amount: '100' })).toEqual({ ok: true, data: { balanceCents: 27000 } })
  })

  it('adjusts down with an adjustment only, and never below zero', async () => {
    as(adminId)
    expect(await grant({ direction: 'remove', amount: '10', reason: 'goodwill' })).toMatchObject({ ok: false, fields: { reason: expect.any(String) } })
    expect(await grant({ direction: 'remove', amount: '500', reason: 'admin_adjust', confirm: '500.00', note: 'Correction' })).toMatchObject({
      ok: false,
      fields: { amount: 'The balance cannot go below zero' },
    })
    expect(await grant({ direction: 'remove', amount: '70', reason: 'admin_adjust', note: 'Duplicate grant' })).toEqual({ ok: true, data: { balanceCents: 20000 } })
    // A lowering adjustment queues no credit notice.
    expect((await db().query(`select count(*)::int n from public.notification_outbox where user_id = $1 and kind = 'credit_issued'`, [ownerId])).rows[0].n).toBe(3)
  })

  it('every grant is audited and shows who and why on the credit screen', async () => {
    expect((await audits()).map((a) => a.after.delta_cents)).toEqual([2000, 15000, 10000, -7000])
    const screen = await loadCreditScreen(adminId, householdId)
    expect(screen.ledger.map((r) => r.deltaCents)).toEqual([-7000, 10000, 15000, 2000])
    expect(screen.ledger[0]).toMatchObject({ reason: 'admin_adjust', note: 'Duplicate grant', by: 'Admin' })
    expect(screen.households.find((h) => h.id === householdId)?.balanceCents).toBe(20000)
    // Ledger rows can never be edited.
    await expect(db().query(`update public.credit_ledger set delta_cents = 1 where household_id = $1`, [householdId])).rejects.toThrow()
  })
})
