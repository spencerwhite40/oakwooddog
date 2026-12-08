import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// Plug and play: scheduled jobs through one tick with heartbeats, the admin Go-live page, its test buttons,
// the production start-up check, and each outside service with its key present (HTTP mocked).

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '10.7.0.9' }),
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
process.env.CRON_SECRET = 'test-cron-secret-0123456789'

const { db } = await import('@/lib/db')
const { resetEnv, productionProblems } = await import('@/lib/env')
const { DEV_COOKIE, signDev } = await import('@/lib/auth')
const { CRON_JOBS, dueJobs, firesAt } = await import('@/lib/cronJobs')
const tick = await import('@/app/api/cron/tick/route')
const unclaimed = await import('@/app/api/cron/unclaimed/route')
const { loadGoLive, staleAfterMinutes } = await import('@/server/goLive')
const { goLiveTest } = await import('@/server/goLiveTests')
const { runGoLiveTest } = await import('@/server/goLiveActions')
const { sendSms, normalizePhone } = await import('@/lib/sms')
const { sendMail } = await import('@/lib/mail')
const { pushSender } = await import('@/lib/push')
const { seedAdmin } = await import('@opc/db')

const q = async (text: string, args: unknown[] = []) => (await db().query(text, args)).rows
const auth = { authorization: 'Bearer test-cron-secret-0123456789' }

const ENV_KEYS = [
  'APP_ENV',
  'RESEND_API_KEY',
  'MAIL_FROM',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_FROM',
  'ADMIN_ONCALL_PHONE',
  'STRIPE_SECRET_KEY',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'MAPBOX_TOKEN',
  'SITE_URL',
  'EXPO_ACCESS_TOKEN',
] as const
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  resetEnv()
  vi.unstubAllGlobals()
})
const withEnv = (vars: Partial<Record<(typeof ENV_KEYS)[number], string>>) => {
  Object.assign(process.env, vars)
  resetEnv()
}

let adminId: string
beforeAll(async () => {
  const c = await db().connect()
  try {
    adminId = (await seedAdmin(c, 'golive-admin@example.test', 'a-long-enough-password')).id
  } finally {
    c.release()
  }
})

describe('scheduled jobs', () => {
  it('match the schedules in vercel.json', () => {
    const { crons } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { crons: { path: string; schedule: string }[] }
    const fromFile = crons.map((c) => [c.path.replace('/api/cron/', ''), c.schedule]).sort()
    const fromCode = CRON_JOBS.map((j) => [j.name, j.schedule]).sort()
    expect(fromCode).toEqual(fromFile)
  })

  it('work out which jobs are due', () => {
    expect(firesAt('*/5 * * * *', new Date('2026-12-08T10:05:00Z'))).toBe(true)
    expect(firesAt('*/5 * * * *', new Date('2026-12-08T10:06:00Z'))).toBe(false)
    expect(firesAt('30 8 * * *', new Date('2026-12-08T08:30:00Z'))).toBe(true)
    const at0 = dueJobs(new Date('2026-12-08T09:00:20Z')).map((j) => j.name)
    expect(at0).toEqual(expect.arrayContaining(['incidents', 'notifications', 'billing', 'payouts', 'data-requests', 'pay', 'calendars']))
    expect(at0).not.toContain('stats')
    // A 5-minute scheduler still catches the 08:30 job at 08:34.
    expect(dueJobs(new Date('2026-12-08T08:34:00Z'), 5).map((j) => j.name)).toContain('retention')
    expect(dueJobs(new Date('2026-12-08T08:34:00Z'), 1).map((j) => j.name)).not.toContain('retention')
    expect(dueJobs(new Date('2026-12-08T10:03:00Z')).map((j) => j.name)).toEqual(['incidents'])
  })

  it('the tick needs the secret, runs every due job, keeps going past a failure and records heartbeats', async () => {
    expect((await tick.POST(new Request('http://x/api/cron/tick'))).status).toBe(401)
    expect((await tick.POST(new Request('http://x/api/cron/tick', { headers: { authorization: 'Bearer wrong' } }))).status).toBe(401)

    const original = CRON_JOBS.map((j) => j.run)
    const order: string[] = []
    CRON_JOBS.forEach((j) => {
      ;(j as { run: unknown }).run = async () => {
        order.push(j.name)
        if (j.name === 'weather') throw new Error('weather service down')
        return { did: j.name }
      }
    })
    try {
      const res = await tick.POST(new Request('http://x/api/cron/tick?window=60', { method: 'POST', headers: auth }))
      const body = await res.json()
      expect(res.status).toBe(500)
      expect(body.failed).toBe(1)
      expect(body.ran).toBeGreaterThan(5)
      expect(body.jobs.find((j: { job: string }) => j.job === 'weather').ok).toBe(false)
      expect(body.jobs.find((j: { job: string }) => j.job === 'waitlist').ok).toBe(true)
      // Notifications go last so messages queued by the other jobs go out on the same tick.
      expect(order.at(-1)).toBe('notifications')
    } finally {
      CRON_JOBS.forEach((j, i) => ((j as { run: unknown }).run = original[i]))
    }
    const rows = await q(`select job, last_ok, last_error, runs, failures from public.cron_runs where job in ('weather', 'waitlist') order by job`)
    expect(rows).toEqual([
      { job: 'waitlist', last_ok: true, last_error: null, runs: 1, failures: 0 },
      { job: 'weather', last_ok: false, last_error: 'weather service down', runs: 1, failures: 1 },
    ])
  })

  it('a single job route also records its heartbeat', async () => {
    const res = await unclaimed.GET(new Request('http://x/api/cron/unclaimed', { headers: auth }))
    expect(res.status).toBe(200)
    expect((await q(`select last_ok from public.cron_runs where job = 'unclaimed'`))[0]).toEqual({ last_ok: true })
  })

  it('call a job late after three missed runs', () => {
    expect(staleAfterMinutes('* * * * *')).toBe(20)
    expect(staleAfterMinutes('*/15 * * * *')).toBe(45)
    expect(staleAfterMinutes('0 * * * *')).toBe(180)
    expect(staleAfterMinutes('0 8 * * *')).toBe(26 * 60)
  })
})

describe('production start-up check', () => {
  const full = {
    APP_ENV: 'production',
    DATABASE_URL: 'postgres://x',
    SITE_URL: 'https://oakwood.example',
    SUPABASE_URL: 'https://p.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    STRIPE_SECRET_KEY: 'sk_test_abc',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
    STRIPE_WEBHOOK_SECRET: 'whsec_abc',
    RESEND_API_KEY: 're_abc',
    MAIL_FROM: 'Oakwood <hello@oakwood.example>',
    ACCESS_KEY: 'a2V5',
    CRON_SECRET: 'a-cron-secret-of-enough-length',
  }

  it('passes with every required setting, and is silent outside production', () => {
    expect(productionProblems(full)).toEqual([])
    expect(productionProblems({ APP_ENV: 'staging' })).toEqual([])
  })

  it('names each missing or wrong setting', () => {
    const p = productionProblems({ ...full, RESEND_API_KEY: '', STRIPE_WEBHOOK_SECRET: undefined, DEV_AUTH: '1', SITE_URL: 'http://oakwood.example' })
    expect(p.join('\n')).toMatch(/RESEND_API_KEY/)
    expect(p.join('\n')).toMatch(/STRIPE_WEBHOOK_SECRET/)
    expect(p.join('\n')).toMatch(/DEV_AUTH/)
    expect(p.join('\n')).toMatch(/https/)
    expect(productionProblems({ ...full, STRIPE_SECRET_KEY: 'sk_live_abc' }).join()).toMatch(/ALLOW_LIVE_STRIPE/)
    expect(productionProblems({ ...full, STRIPE_SECRET_KEY: 'sk_live_abc', ALLOW_LIVE_STRIPE: '1' })).toEqual([])
    expect(productionProblems({ ...full, MAIL_FROM: 'Oakwood Pet Care <hello@example.com>' }).join()).toMatch(/MAIL_FROM/)
  })

  it('the start-up hook refuses to start production with a missing setting', async () => {
    const { register } = await import('@/instrumentation')
    const before = { APP_ENV: process.env.APP_ENV, NEXT_RUNTIME: process.env.NEXT_RUNTIME }
    process.env.NEXT_RUNTIME = 'nodejs'
    process.env.APP_ENV = 'production'
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(register()).rejects.toThrow(/STRIPE_SECRET_KEY/)
    } finally {
      process.env.APP_ENV = before.APP_ENV
      if (before.NEXT_RUNTIME === undefined) delete process.env.NEXT_RUNTIME
      else process.env.NEXT_RUNTIME = before.NEXT_RUNTIME
      err.mockRestore()
    }
    await expect(register()).resolves.toBeUndefined()
  })
})

describe('Go-live page data', () => {
  it('lists every service and never includes a secret value', async () => {
    withEnv({
      RESEND_API_KEY: 're_secret_value_123',
      MAIL_FROM: 'Oakwood Pet Care <hello@oakwood.example>',
      STRIPE_SECRET_KEY: 'sk_test_secret_value_456',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_pub',
      TWILIO_ACCOUNT_SID: 'AC_secret_sid',
      TWILIO_AUTH_TOKEN: 'tw_secret_token',
      TWILIO_FROM: '+19375550000',
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'anon_secret_789',
      SITE_URL: 'https://oakwood-test.onrender.com',
    })
    const g = await loadGoLive()
    const ids = g.checks.map((c) => c.id)
    expect(ids).toEqual(['database', 'supabase', 'email', 'sms', 'stripe', 'maps', 'push', 'domain', 'production', 'secrets', 'alerts', 'jobs', 'legal', 'demo'])
    const by = Object.fromEntries(g.checks.map((c) => [c.id, c]))
    expect(by.email!.status).toBe('ok')
    expect(by.sms!.status).toBe('ok')
    expect(by.stripe!.status).toBe('missing')
    expect(by.stripe!.now).toMatch(/STRIPE_WEBHOOK_SECRET/)
    expect(by.supabase!.status).toBe('warning')
    expect(by.domain!.status).toBe('warning')
    expect(by.production!.status).toBe('warning')
    expect(by.legal!.status).toBe('warning')
    expect(by.jobs!.status).not.toBe('missing')
    expect(g.blockers.join()).toMatch(/STRIPE_WEBHOOK_SECRET/)
    const text = JSON.stringify(g)
    for (const secret of ['re_secret_value_123', 'sk_test_secret_value_456', 'AC_secret_sid', 'tw_secret_token', 'anon_secret_789', 'test-cron-secret']) {
      expect(text).not.toContain(secret)
    }
  })

  it('the test buttons are for admins only and are audited', async () => {
    jar.clear()
    await expect(runGoLiveTest('email')).rejects.toBeInstanceOf(Redirect)
    jar.set(DEV_COOKIE, signDev(adminId))
    const r = await runGoLiveTest('email')
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/not connected/i)
    expect(await runGoLiveTest('nope' as never)).toMatchObject({ ok: false })
    expect((await q(`select entity_id from public.audit_log where action = 'golive_test' and actor_id = $1`, [adminId])).map((x) => x.entity_id)).toEqual(['email'])
  })
})

describe('services with their keys present', () => {
  type Call = { url: string; init?: RequestInit }
  const fakeFetch = (respond: (url: string, init?: RequestInit) => Response) => {
    const calls: Call[] = []
    const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      calls.push({ url, init })
      return respond(url, init)
    })
    return { f: f as unknown as typeof fetch, calls }
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('Resend: sends through the API with the key and from address', async () => {
    withEnv({ RESEND_API_KEY: 're_test_key', MAIL_FROM: 'Oakwood Pet Care <hello@oakwood.example>' })
    const { f, calls } = fakeFetch(() => json({ id: 'email_123' }))
    vi.stubGlobal('fetch', f)
    const r = await sendMail({ to: 'owner@example.test', subject: 'Hi', text: 'Body', tag: 'receipt' })
    expect(r).toEqual({ ok: true, id: 'email_123' })
    expect(calls[0]!.url).toBe('https://api.resend.com/emails')
    const body = JSON.parse(String(calls[0]!.init!.body))
    expect(body).toMatchObject({ from: 'Oakwood Pet Care <hello@oakwood.example>', to: 'owner@example.test', subject: 'Hi', text: 'Body' })
    expect(new Headers(calls[0]!.init!.headers).get('authorization')).toBe('Bearer re_test_key')
    // A refusal is reported, never thrown.
    vi.stubGlobal('fetch', fakeFetch(() => json({ name: 'validation_error', message: 'domain not verified', statusCode: 403 }, 403)).f)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await sendMail({ to: 'owner@example.test', subject: 'Hi', text: 'Body' })).ok).toBe(false)
    err.mockRestore()
  })

  it('Twilio: E.164 numbers, basic auth and the from number', async () => {
    expect(normalizePhone('(937) 555-0123')).toBe('+19375550123')
    expect(normalizePhone('1-937-555-0123')).toBe('+19375550123')
    expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958')
    expect(normalizePhone('555-0123')).toBeNull()
    withEnv({ TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+19375550000' })
    const { f, calls } = fakeFetch(() => json({ sid: 'SM123' }, 201))
    vi.stubGlobal('fetch', f)
    expect(await sendSms({ to: '937.555.0123', body: 'On my way' })).toEqual({ ok: true, id: 'SM123' })
    expect(calls[0]!.url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages.json')
    const form = new URLSearchParams(String(calls[0]!.init!.body))
    expect(Object.fromEntries(form)).toEqual({ To: '+19375550123', From: '+19375550000', Body: 'On my way' })
    expect(new Headers(calls[0]!.init!.headers).get('authorization')).toBe(`Basic ${Buffer.from('ACtest:tok').toString('base64')}`)
    // A number that has replied STOP: Twilio answers 400 (code 21610); the send is reported as failed.
    vi.stubGlobal('fetch', fakeFetch(() => json({ code: 21610, message: 'Attempt to send to unsubscribed recipient' }, 400)).f)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await sendSms({ to: '9375550123', body: 'x' })).ok).toBe(false)
    err.mockRestore()
  })

  it('Go-live test text goes to the on-call phone', async () => {
    withEnv({ TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+19375550000', ADMIN_ONCALL_PHONE: '937-555-0199' })
    const { f, calls } = fakeFetch(() => json({ sid: 'SM9' }, 201))
    vi.stubGlobal('fetch', f)
    const r = await goLiveTest('sms', { adminEmail: null })
    expect(r).toEqual({ ok: true, message: 'Sent to the phone ending in 0199.' })
    expect(new URLSearchParams(String(calls[0]!.init!.body)).get('To')).toBe('+19375550199')
  })

  it('Go-live Stripe check: account, then the webhook endpoint and its events', async () => {
    withEnv({ STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_x', SITE_URL: 'https://oakwood.example' })
    const events = ['payment_intent.succeeded', 'payment_intent.payment_failed', 'charge.refunded', 'setup_intent.succeeded']
    const stripeApi = (hooks: unknown[]) =>
      fakeFetch((url) =>
        url.endsWith('/account') ? json({ charges_enabled: true, settings: { dashboard: { display_name: 'Oakwood Pet Care' } } }) : json({ data: hooks }),
      )
    let api = stripeApi([{ url: 'https://oakwood.example/api/stripe/webhook', status: 'enabled', enabled_events: events }])
    expect(await goLiveTest('stripe', { adminEmail: null }, api.f)).toMatchObject({ ok: true, message: expect.stringMatching(/test mode.*webhook is set up/) })
    expect(new Headers(api.calls[0]!.init!.headers).get('authorization')).toBe('Bearer sk_test_abc')

    api = stripeApi([{ url: 'https://oakwood.example/api/stripe/webhook', status: 'enabled', enabled_events: ['payment_intent.succeeded'] }])
    expect(await goLiveTest('stripe', { adminEmail: null }, api.f)).toMatchObject({ ok: false, message: expect.stringMatching(/missing these events: payment_intent.payment_failed/) })

    api = stripeApi([])
    expect(await goLiveTest('stripe', { adminEmail: null }, api.f)).toMatchObject({ ok: false, message: expect.stringMatching(/No webhook goes to https:\/\/oakwood.example\/api\/stripe\/webhook/) })

    const bad = fakeFetch(() => json({ error: { message: 'Invalid API Key' } }, 401))
    expect(await goLiveTest('stripe', { adminEmail: null }, bad.f)).toMatchObject({ ok: false, message: expect.stringMatching(/did not accept/) })
  })

  it('Go-live Supabase and Mapbox checks', async () => {
    withEnv({ SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', MAPBOX_TOKEN: 'pk.mb' })
    const ok = fakeFetch(() => json({ external: { email: true }, mailer_autoconfirm: false }))
    expect(await goLiveTest('supabase', { adminEmail: null }, ok.f)).toEqual({ ok: true, message: 'Sign-in is reachable.' })
    expect(ok.calls[0]!.url).toBe('https://proj.supabase.co/auth/v1/settings')
    const loose = fakeFetch(() => json({ external: { email: true }, mailer_autoconfirm: true }))
    expect(await goLiveTest('supabase', { adminEmail: null }, loose.f)).toMatchObject({ ok: false, message: expect.stringMatching(/Confirm email/) })
    expect(await goLiveTest('supabase', { adminEmail: null }, fakeFetch(() => json({}, 401)).f)).toMatchObject({ ok: false })
    expect(await goLiveTest('mapbox', { adminEmail: null }, fakeFetch(() => json({ features: [] })).f)).toEqual({ ok: true, message: 'Maps are connected.' })
  })

  it('Expo push: goes to Expo on staging and production even without an access token', async () => {
    withEnv({ APP_ENV: 'staging' })
    expect(pushSender().mode).toBe('expo')
    withEnv({ APP_ENV: 'test' })
    expect(pushSender().mode).toBe('fake')
    const { f, calls } = fakeFetch(() => json({ data: [{ status: 'ok', id: 't1' }] }))
    const { ExpoPush } = await import('@/lib/push')
    await new ExpoPush(null, f).send([{ to: 'ExponentPushToken[x]', title: 't', body: 'b' }])
    expect(new Headers(calls[0]!.init!.headers).get('authorization')).toBeNull()
  })
})
