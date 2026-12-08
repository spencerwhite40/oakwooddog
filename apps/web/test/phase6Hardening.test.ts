import { beforeAll, describe, expect, it } from 'vitest'
import { signInAs } from './phase6.fixtures'
import { approvedWalker, as, createUser, openShift, ownerWithDog, refused, rpc, sql } from '../../../packages/db/test/helpers'

// WP-6.10 hardening: the price column grant, write_audit per role, rate limits on the remaining actions and the
// security headers from next.config.

const { underLimit } = await import('@/lib/rateLimit')
const { mfaVerify } = await import('@/server/adminMfa')
const { contentSecurityPolicy, securityHeaders } = await import('@/lib/securityHeaders')
const nextConfig = (await import('../next.config')).default

let home: Awaited<ReturnType<typeof ownerWithDog>>
let walker: string
let shift: string

beforeAll(async () => {
  home = await ownerWithDog('Grant')
  walker = await approvedWalker('Gail')
  shift = await openShift(home.hh, home.dog, 48)
  await sql(`update public.shifts set state = 'claimed', walker_id = $2, claimed_at = now(), customer_price_cents = 2800 where id = $1`, [shift, walker])
})

describe('customer price column grant', () => {
  it('refuses a walker who selects customer_price_cents, and lets them read the rest of their shift', async () => {
    await refused(as(walker, (c) => c.query(`select customer_price_cents from public.shifts where id = $1`, [shift])))
    await refused(as(walker, (c) => c.query(`select * from public.shifts where id = $1`, [shift])))
    const r = await as(walker, (c) => c.query(`select id, locked_pay_cents, state from public.shifts where id = $1`, [shift]))
    expect(r.rows).toEqual([expect.objectContaining({ id: shift, state: 'claimed' })])
  })

  it('lets whole rows be read through shift_rows, with the price only for the owner', async () => {
    const row = (who: string) => as(who, async (c) => (await c.query(`select * from public.shift_rows where id = $1`, [shift])).rows[0])
    expect((await row(walker))).toEqual(expect.objectContaining({ id: shift, state: 'claimed', customer_price_cents: null }))
    expect((await row(home.owner)).customer_price_cents).toBe(2800)
  })

  it('answers shift_price_cents for the owner and an admin only', async () => {
    const admin = await createUser('admin', 'Adele')
    const other = await ownerWithDog('Nosy')
    const price = (who: string) => as(who, async (c) => (await c.query(`select public.shift_price_cents($1) p`, [shift])).rows[0].p)
    expect(await price(home.owner)).toBe(2800)
    expect(await price(admin)).toBe(2800)
    expect(await price(walker)).toBeNull()
    expect(await price(other.owner)).toBeNull()
    await refused(as(null, (c) => c.query(`select public.shift_price_cents($1)`, [shift])))
  })
})

describe('write_audit per role', () => {
  const audit = (who: string, action: string) => as(who, (c) => c.query(`select public.write_audit($1, 'test', 'x', null, null, null)`, [action]))

  it('lets each role write only its listed actions, and admins any', async () => {
    await audit(home.owner, 'home_access_view')
    await audit(walker, 'payout_account_create')
    await refused(audit(walker, 'home_access_view'))
    await refused(audit(home.owner, 'payout_account_create'))
    await refused(audit(home.owner, 'payout_mark_paid'))
    const admin = await createUser('admin', 'Audra')
    await audit(admin, 'payout_mark_paid')
    await refused(as(null, (c) => c.query(`select public.write_audit('x', 'y', 'z', null, null, null)`)), /permission denied/)
    expect((await sql(`select action from public.audit_log where entity = 'test' order by created_at`)).rows.map((r) => r.action)).toEqual([
      'home_access_view',
      'payout_account_create',
      'payout_mark_paid',
    ])
  })

  it('still lets the trusted server step write any action', async () => {
    expect((await rpc({ uid: null, role: 'service_role' }, 'shift_price_cents', [shift])) ?? null).not.toBeUndefined()
    await as({ uid: null, role: 'service_role' }, (c) => c.query(`select public.write_audit('cron_note', 'test2', 'x', null, null, null)`))
    expect((await sql(`select count(*)::int n from public.audit_log where entity = 'test2'`)).rows[0].n).toBe(1)
  })
})

describe('rate limits on the remaining actions', () => {
  it('stops the admin second step after five tries in 15 minutes', async () => {
    const admin = await createUser('admin', 'Mfa')
    signInAs(admin)
    expect(await mfaVerify('factor', '12')).toEqual({ error: expect.stringMatching(/6-digit/) })
    for (let i = 0; i < 5; i++) expect(await underLimit('mfa-verify', admin, 5, 900)).toBe(true)
    expect(await mfaVerify('factor', '123456')).toEqual({ error: expect.stringMatching(/Too many tries/) })
  })
})

describe('security headers', () => {
  it('sends CSP, HSTS and COOP on every route', async () => {
    const rules = await nextConfig.headers!()
    expect(rules).toHaveLength(1)
    expect(rules[0]!.source).toBe('/(.*)')
    const h = Object.fromEntries(rules[0]!.headers.map((x) => [x.key, x.value]))
    expect(h['Strict-Transport-Security']).toBe('max-age=63072000; includeSubDomains; preload')
    expect(h['Cross-Origin-Opener-Policy']).toBe('same-origin')
    expect(h['X-Frame-Options']).toBe('DENY')
    expect(h['Content-Security-Policy']).toContain("frame-ancestors 'none'")
  })

  it('allows only Stripe, analytics and the Supabase project, and no eval in production', () => {
    const csp = contentSecurityPolicy({ dev: false, supabaseUrl: 'https://abc.supabase.co/some/path' })
    const d = Object.fromEntries(csp.split('; ').map((x) => [x.split(' ')[0], x.split(' ').slice(1)]))
    expect(d['default-src']).toEqual(["'self'"])
    expect(d['script-src']).toEqual(["'self'", "'unsafe-inline'", 'https://js.stripe.com', 'https://plausible.io'])
    expect(d['frame-src']).toEqual(['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'])
    expect(d['connect-src']).toContain('https://api.stripe.com')
    expect(d['img-src']).toContain('https://abc.supabase.co')
    expect(d['object-src']).toEqual(["'none'"])
    expect(d['form-action']).toEqual(["'self'", 'https://connect.stripe.com'])
    expect(csp).toContain('upgrade-insecure-requests')
    expect(csp).not.toContain('unsafe-eval')
    expect(contentSecurityPolicy({ dev: true })).toContain("'unsafe-eval'")
    expect(contentSecurityPolicy({ dev: false, supabaseUrl: 'javascript:alert(1)' })).not.toContain('javascript')
    expect(securityHeaders({ dev: false }).map((x) => x.key)).toContain('Permissions-Policy')
  })
})
