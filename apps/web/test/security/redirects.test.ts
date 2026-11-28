import { afterEach, describe, expect, it, vi } from 'vitest'
import { fd, redirectOf } from '../phase6.fixtures'
import { createUser, sql } from '../../../../packages/db/test/helpers'

// S-05 open redirects (finding 7): the sign-in return path (also used by "Sign in again" on the privacy page)
// and the email link landing route. Each must send the person only to a path on this site.

const fakeSupabase = { auth: { exchangeCodeForSession: async () => ({ error: null }) } }
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), supabase: async () => fakeSupabase }))

const { safeReturnPath } = await import('@/lib/safeRedirect')
const { signInAction } = await import('@/server/authActions')
const { GET: callback } = await import('@/app/auth/callback/route')
const { resetEnv } = await import('@/lib/env')

const OFF_SITE = [
  '//evil.example/x',
  '/\\evil.example',
  '/\\/evil.example',
  '/\t/evil.example',
  '/\n/evil.example',
  '/ /evil.example',
  '\\\\evil.example',
  'https://evil.example',
  'javascript:alert(1)',
  '/\r\n/evil.example',
  'evil.example',
]

/** Where a browser would land if it followed this redirect from the site. */
const lands = (to: string) => new URL(to, 'https://oakwood.example').origin

describe('safeReturnPath', () => {
  it('turns every off-site form into the fallback', () => {
    for (const next of OFF_SITE) expect(safeReturnPath(next, '/app'), JSON.stringify(next)).toBe('/app')
  })
  it('keeps a plain path with its query and hash', () => {
    expect(safeReturnPath('/app/settings/privacy?x=1#close', '/app')).toBe('/app/settings/privacy?x=1#close')
    expect(safeReturnPath('/app/../admin', '/app')).toBe('/admin')
    expect(lands(safeReturnPath('/%2F%2Fevil.example', '/app'))).toBe('https://oakwood.example')
  })
})

describe('sign-in return path', () => {
  it('ignores an off-site next and goes home, and keeps an on-site one', async () => {
    const uid = await createUser('owner', 'Rhea')
    const email = (await sql(`select email from public.profiles where id = $1`, [uid])).rows[0].email
    for (const next of OFF_SITE) {
      await sql(`delete from public.rate_limit_hits`)
      const to = await redirectOf(signInAction({}, fd({ email, password: 'whatever-password', next })))
      expect(to, JSON.stringify(next)).toBe('/app')
    }
    const back = await redirectOf(signInAction({}, fd({ email, password: 'whatever-password', next: '/app/settings/privacy' })))
    expect(back).toBe('/app/settings/privacy')
  })
})

describe('email link landing route', () => {
  afterEach(() => {
    delete process.env.SUPABASE_URL
    delete process.env.SUPABASE_ANON_KEY
    resetEnv()
  })

  it('never leaves the site, whatever next says', async () => {
    process.env.SUPABASE_URL = 'https://project.supabase.example'
    process.env.SUPABASE_ANON_KEY = 'anon-key-for-tests'
    resetEnv()
    for (const next of OFF_SITE) {
      const req = new Request(`https://oakwood.example/auth/callback?code=abc&next=${encodeURIComponent(next)}`)
      const res = await callback(req as never)
      expect(lands(res.headers.get('location')!), JSON.stringify(next)).toBe('https://oakwood.example')
    }
    const ok = await callback(new Request(`https://oakwood.example/auth/callback?code=abc&next=${encodeURIComponent('/reset')}`) as never)
    expect(new URL(ok.headers.get('location')!).pathname).toBe('/reset')
  })
})
