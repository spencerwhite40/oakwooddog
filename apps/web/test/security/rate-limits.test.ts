import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from '../../../../packages/db/test/helpers'

// S-01: every abusable entry point stops after its limit. Where a test fills a bucket with underLimit first,
// it is checking that the action uses that bucket and key, then refuses without doing the work.

const net = vi.hoisted(() => {
  process.env.DEV_AUTH = '1'
  return { ip: '10.9.0.1' }
})
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ 'x-forwarded-for': net.ip }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

const { underLimit } = await import('@/lib/rateLimit')
const { resetEnv } = await import('@/lib/env')
const auth = await import('@/server/authActions')
const { submitContact, submitMeetGreet, submitWalkerInterest } = await import('@/server/publicForms')
const { checkAddress } = await import('@/server/areaCheck')
const { sendMessage } = await import('@/server/chat')
const { createTicket } = await import('@/server/support')
const walkerSession = await import('@/app/api/walker/session/route')
const walkerRefresh = await import('@/app/api/walker/session/refresh/route')

const TOO_MANY = /too many|a lot of messages/i
const form = (o: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) f.set(k, v)
  return f
}
const fill = async (bucket: string, key: string, max: number, windowS: number) => {
  for (let i = 0; i < max; i++) expect(await underLimit(bucket, key, max, windowS)).toBe(true)
}
const signIn = (email: string) => auth.signInAction({}, form({ email, password: 'not-the-password' }))
const json = (body: unknown, ip: string) =>
  new Request('http://x/api/walker/session', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': ip } })

beforeEach(async () => {
  await sql(`delete from public.rate_limit_hits`)
  net.ip = '10.9.0.1'
})

describe('web sign-in (finding 9)', () => {
  it('stops one address after ten tries on one email', async () => {
    for (let i = 0; i < 10; i++) expect((await signIn('nobody@example.test')).message).not.toMatch(TOO_MANY)
    expect((await signIn('nobody@example.test')).message).toMatch(TOO_MANY)
  })

  it('stops one email after twenty tries spread over many addresses, whatever the letter case', async () => {
    for (let i = 0; i < 20; i++) {
      net.ip = `10.9.1.${i}`
      expect((await signIn(i % 2 ? 'Target@Example.test' : 'target@example.test')).message).not.toMatch(TOO_MANY)
    }
    net.ip = '10.9.1.200'
    expect((await signIn('target@example.test')).message).toMatch(TOO_MANY)
  })

  it('stops one address after fifty tries across different emails', async () => {
    for (let i = 0; i < 50; i++) expect((await signIn(`spray${i}@example.test`)).message).not.toMatch(TOO_MANY)
    expect((await signIn('spray-last@example.test')).message).toMatch(TOO_MANY)
  })
})

describe('other account forms', () => {
  it('sign-up: ten an hour from one address', async () => {
    await fill('signup', net.ip, 10, 3600)
    const r = await auth.signUpAction({}, form({ firstName: 'Rae', lastName: 'Lim', email: 'rae@example.test', phone: '937-555-0100', password: 'a-long-enough-password', terms: 'on' }))
    expect(r.message).toMatch(TOO_MANY)
    expect((await sql(`select count(*)::int n from public.profiles where email = 'rae@example.test'`)).rows[0].n).toBe(0)
  })

  it('forgot password: five an hour', async () => {
    for (let i = 0; i < 5; i++) expect((await auth.forgotAction({}, form({ email: 'a@example.test' }))).ok).toBe(true)
    expect((await auth.forgotAction({}, form({ email: 'b@example.test' }))).message).toMatch(TOO_MANY)
  })

  it('resend verification: five an hour', async () => {
    for (let i = 0; i < 5; i++) expect((await auth.resendVerifyAction({}, form({ email: 'a@example.test' }))).ok).toBe(true)
    expect((await auth.resendVerifyAction({}, form({ email: 'a@example.test' }))).message).toMatch(TOO_MANY)
  })

  describe('with sign-in by email configured', () => {
    beforeEach(() => {
      process.env.SUPABASE_URL = 'https://project.supabase.example'
      process.env.SUPABASE_ANON_KEY = 'anon-key-for-tests'
      resetEnv()
    })
    afterEach(() => {
      delete process.env.SUPABASE_URL
      delete process.env.SUPABASE_ANON_KEY
      resetEnv()
    })
    it('reset password: ten an hour, refused before any call to the auth service', async () => {
      await fill('reset', net.ip, 10, 3600)
      expect((await auth.resetAction({}, form({ password: 'a-long-enough-password', confirm: 'a-long-enough-password' }))).message).toMatch(TOO_MANY)
    })
  })
})

describe('public forms', () => {
  it('meet-and-greet, walker interest and contact: five an hour from one address', async () => {
    await fill('meet', '10.9.2.1', 5, 3600)
    const meet = { name: 'Test Person', email: 'person@example.test', phone: '937-555-0100', address: '100 Far Hills Ave, Oakwood, OH 45419', dogCount: '1', dogsText: 'One beagle', preferredTimes: 'Mornings' }
    expect(await submitMeetGreet(form(meet), '10.9.2.1')).toMatchObject({ status: 'error', message: expect.stringMatching(TOO_MANY) })

    await fill('walker_interest', '10.9.2.1', 5, 3600)
    const interest = { name: 'Test Walker', email: 'w@example.test', phone: '9375550101', address: '1 Main St, Dayton OH', notes: 'Mornings' }
    expect(await submitWalkerInterest(form(interest), '10.9.2.1')).toMatchObject({ status: 'error', message: expect.stringMatching(TOO_MANY) })

    await fill('contact', '10.9.2.1', 5, 3600)
    const contact = { name: 'Test Person', email: 'person@example.test', topic: 'booking', message: 'Hello there, a question.' }
    expect(await submitContact(form(contact), '10.9.2.1')).toMatchObject({ status: 'error', message: expect.stringMatching(TOO_MANY) })
  })

  it('area checker: thirty an hour', async () => {
    await fill('area_check', net.ip, 30, 3600)
    expect(await checkAddress('100 Far Hills Ave, Oakwood, OH')).toMatchObject({ kind: 'unknown', message: expect.stringMatching(TOO_MANY) })
  })

  it('support ticket: ten an hour per person', async () => {
    const userId = '00000000-0000-4000-8000-00000000c0de'
    await fill('support_ticket', userId, 10, 3600)
    const r = await createTicket({ userId, email: 'p@example.test', topic: 'other', message: 'Another message about my walk.' })
    expect(r.ok === false && r.message).toMatch(TOO_MANY)
  })
})

describe('chat', () => {
  it('thirty messages a minute per person', async () => {
    const userId = '00000000-0000-4000-8000-00000000c4a7'
    await fill('chat_send', userId, 30, 60)
    const r = await sendMessage({ userId, role: 'owner' } as never, { threadId: '00000000-0000-4000-8000-000000000001', body: 'hello' })
    expect(r).toMatchObject({ ok: false, code: 'RATE_LIMITED' })
  })
})

describe('walker app sign-in', () => {
  it('ten tries per email, from any address', async () => {
    for (let i = 0; i < 10; i++) expect((await walkerSession.POST(json({ email: 'walker@example.test', password: 'wrong' }, `10.9.3.${i}`))).status).not.toBe(429)
    const r = await walkerSession.POST(json({ email: 'WALKER@example.test', password: 'wrong' }, '10.9.3.99'))
    expect(r.status).toBe(429)
  })

  it('thirty tries per address, across emails', async () => {
    for (let i = 0; i < 30; i++) expect((await walkerSession.POST(json({ email: `w${i}@example.test`, password: 'wrong' }, '10.9.4.1'))).status).not.toBe(429)
    expect((await walkerSession.POST(json({ email: 'w-last@example.test', password: 'wrong' }, '10.9.4.1'))).status).toBe(429)
  })

  it('refresh: thirty per token in fifteen minutes', async () => {
    const refreshToken = 'opcw1.not-a-real-token.0123456789abcdefghijklmn'
    await fill('walker-refresh', refreshToken.slice(-24), 30, 900)
    const r = await walkerRefresh.POST(new Request('http://x/api/walker/session/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }), headers: { 'content-type': 'application/json' } }))
    expect(r.status).toBe(429)
  })
})
