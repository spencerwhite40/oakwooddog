import 'server-only'
import { getConfig } from '@/lib/config'
import { CRON_JOBS, cronRuns, type CronRun } from '@/lib/cronJobs'
import { withService } from '@/lib/db'
import { env, productionProblems } from '@/lib/env'
import { LEGAL_PAGES, loadLegal } from '@/lib/legal'

/**
 * The admin Go-live page: one row per outside service or launch step, worked out from the server's settings
 * and data. Values of secrets never leave this file: a row says only whether a setting is there and, where it
 * helps, its kind (a Stripe test or live key, the domain in SITE_URL).
 */
export type CheckStatus = 'ok' | 'missing' | 'warning' | 'info'
export type TestKind = 'email' | 'sms' | 'stripe' | 'supabase' | 'mapbox'

export type GoLiveCheck = {
  id: string
  title: string
  status: CheckStatus
  /** What it unlocks, in plain words. */
  unlocks: string
  /** Where things stand now. */
  now: string
  /** Render environment variable names to paste (names only). */
  vars: string[]
  /** Required before APP_ENV=production will start. */
  required: boolean
  test?: TestKind
}

export type GoLive = {
  checks: GoLiveCheck[]
  ready: number
  total: number
  /** What would stop production from starting, if APP_ENV were production now. */
  blockers: string[]
  jobs: (CronRun & { words: string; schedule: string; stale: boolean })[]
}

const set = (v: string | undefined) => Boolean(v && v.trim())

/** Minutes after which a job's heartbeat counts as stale: three missed runs, at least 20 minutes. */
export function staleAfterMinutes(schedule: string): number {
  const [m, h] = schedule.split(/\s+/)
  if (h !== '*') return 26 * 60
  if (m === '*') return 20
  if (m?.startsWith('*/')) return Math.max(20, Number(m.slice(2)) * 3)
  return 3 * 60
}

export async function loadGoLive(now = new Date()): Promise<GoLive> {
  const e = env()
  const raw = process.env
  const cfg = await getConfig()
  const prod = e.APP_ENV === 'production'
  const checks: GoLiveCheck[] = []

  // Database
  let dbOk = false
  let testCopy = false
  let supabaseDb = false
  let demo = 0
  try {
    const r = await withService(async (c) => ({
      testCopy: (await c.query(`select to_regclass('public.opc_test_bootstrap') is not null as t`)).rows[0].t as boolean,
      // Supabase's auth.users has password columns the local stand-in lacks.
      supabaseDb: (
        await c.query(
          `select exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') as s`,
        )
      ).rows[0].s as boolean,
      demo: Number(
        (await c.query(`select count(*)::int n from public.profiles where demo or email like '%@seed.oakwoodpetcare.test' or email like '%@example.test'`)).rows[0]
          .n,
      ),
    }))
    dbOk = true
    testCopy = r.testCopy
    supabaseDb = r.supabaseDb
    demo = r.demo
  } catch {
    dbOk = false
  }
  checks.push({
    id: 'database',
    title: 'Database',
    status: !dbOk ? 'missing' : supabaseDb && !testCopy ? 'ok' : 'warning',
    unlocks: 'Everything: accounts, dogs, walks and payments are stored here.',
    now: !dbOk
      ? 'The database cannot be reached.'
      : supabaseDb && !testCopy
        ? 'Connected to the Supabase database.'
        : 'Connected to a test database. At launch, point DATABASE_URL at the Supabase database (its tables are made on the next start).',
    vars: ['DATABASE_URL'],
    required: true,
  })

  // Sign-in
  const supa = set(raw.SUPABASE_URL) && set(raw.SUPABASE_ANON_KEY)
  const supaAll = supa && set(raw.SUPABASE_SERVICE_ROLE_KEY)
  checks.push({
    id: 'supabase',
    title: 'Sign-in and file storage (Supabase)',
    status: supaAll ? 'ok' : supa ? 'warning' : 'missing',
    unlocks: 'Real accounts with passwords, password resets, two-step sign-in for you, and storage for dog photos and walk photos.',
    now: supaAll
      ? 'Connected.'
      : supa
        ? 'Sign-in is connected but SUPABASE_SERVICE_ROLE_KEY is missing, so photos cannot be stored.'
        : e.DEV_AUTH === '1'
          ? 'Not connected. The site uses test sign-in (any password works).'
          : 'Not connected. Nobody can sign in.',
    vars: ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
    required: true,
    test: supa ? 'supabase' : undefined,
  })

  // Email
  const mailFrom = raw.MAIL_FROM ?? ''
  const exampleFrom = !mailFrom || /example\.(com|test)/i.test(mailFrom)
  checks.push({
    id: 'email',
    title: 'Email (Resend)',
    status: set(raw.RESEND_API_KEY) ? (exampleFrom ? 'warning' : 'ok') : 'missing',
    unlocks: 'Booking confirmations, receipts, walk reports, reminders and your office alerts.',
    now: set(raw.RESEND_API_KEY)
      ? exampleFrom
        ? 'Connected, but MAIL_FROM still uses the example address. Set it to an address on your verified domain.'
        : `Connected. Sending as ${mailFrom}.`
      : 'Not connected. Emails are only kept in the test outbox; nobody receives them.',
    vars: ['RESEND_API_KEY', 'MAIL_FROM'],
    required: true,
    test: 'email',
  })

  // Texts
  const sms = set(raw.TWILIO_ACCOUNT_SID) && set(raw.TWILIO_AUTH_TOKEN) && set(raw.TWILIO_FROM)
  checks.push({
    id: 'sms',
    title: 'Text messages (Twilio)',
    status: sms ? 'ok' : 'warning',
    unlocks: 'Text alerts: on my way, walk done, and emergency texts to your phone. Without it, these go by email.',
    now: sms ? 'Connected.' : 'Not connected. Texts fall back to email.',
    vars: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'],
    required: false,
    test: 'sms',
  })

  // Payments
  const sk = raw.STRIPE_SECRET_KEY ?? ''
  const live = /^(sk|rk)_live_/.test(sk)
  const stripeParts = [set(sk), set(raw.STRIPE_PUBLISHABLE_KEY), set(raw.STRIPE_WEBHOOK_SECRET)]
  checks.push({
    id: 'stripe',
    title: 'Card payments (Stripe)',
    status: stripeParts.every(Boolean) ? (live || !prod ? 'ok' : 'warning') : 'missing',
    unlocks: 'Saving cards, charging for walks, weekly plan billing, refunds and payouts.',
    now: !set(sk)
      ? 'Not connected. Payments use the built-in test stand-in, which never charges anyone.'
      : !set(raw.STRIPE_PUBLISHABLE_KEY)
        ? 'Secret key set, but STRIPE_PUBLISHABLE_KEY is missing, so the card form cannot load.'
        : !set(raw.STRIPE_WEBHOOK_SECRET)
          ? 'Keys set, but STRIPE_WEBHOOK_SECRET is missing, so Stripe cannot confirm payments and refunds back to the site.'
          : live
            ? 'Connected in live mode: real cards are charged.'
            : 'Connected in test mode: use Stripe test cards. Switch to live keys on launch day.',
    vars: ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', ...(live ? ['ALLOW_LIVE_STRIPE'] : [])],
    required: true,
    test: set(sk) ? 'stripe' : undefined,
  })

  // Maps
  checks.push({
    id: 'maps',
    title: 'Maps (Mapbox)',
    status: set(raw.MAPBOX_TOKEN) && set(raw.MAPBOX_PUBLIC_TOKEN) ? 'ok' : 'info',
    unlocks: 'Street maps on walk reports and your day route, and drive times between homes. Oakwood addresses work without it.',
    now:
      set(raw.MAPBOX_TOKEN) && set(raw.MAPBOX_PUBLIC_TOKEN)
        ? 'Connected.'
        : 'Not connected. Addresses come from the built-in Oakwood list; drive times are estimated from distance.',
    vars: ['MAPBOX_TOKEN', 'MAPBOX_PUBLIC_TOKEN'],
    required: false,
    test: set(raw.MAPBOX_TOKEN) ? 'mapbox' : undefined,
  })

  // Push
  checks.push({
    id: 'push',
    title: 'Phone alerts (walker app)',
    status: prod || set(raw.EXPO_ACCESS_TOKEN) ? 'ok' : 'info',
    unlocks: 'Alerts on your iPhone from the walker app: new bookings, messages and emergencies.',
    now:
      prod || set(raw.EXPO_ACCESS_TOKEN)
        ? 'On. Alerts go to every phone signed in to the walker app.'
        : 'Off on the test copy. On automatically in production; EXPO_ACCESS_TOKEN is only needed if you turn on Expo push security.',
    vars: ['EXPO_ACCESS_TOKEN'],
    required: false,
  })

  // Domain
  const site = e.SITE_URL
  const onRender = /onrender\.com|localhost/i.test(site)
  checks.push({
    id: 'domain',
    title: 'Your domain',
    status: !set(raw.SITE_URL) ? 'missing' : onRender ? 'warning' : site.startsWith('https://') ? 'ok' : 'warning',
    unlocks: 'Your own web address for the site, the links in every email and text, and the address email is sent from.',
    now: !set(raw.SITE_URL)
      ? 'SITE_URL is not set.'
      : onRender
        ? `Using ${new URL(site).host}. Add your domain in Render (Settings, Custom Domains), then set SITE_URL to it.`
        : `Using ${new URL(site).host}.`,
    vars: ['SITE_URL'],
    required: true,
  })

  // Production mode
  const devAuth = e.DEV_AUTH === '1'
  checks.push({
    id: 'production',
    title: 'Production mode',
    status: prod && !devAuth ? 'ok' : 'warning',
    unlocks: 'Turns off test sign-in and the payment stand-in, and checks every required setting at start-up.',
    now:
      prod && !devAuth
        ? 'On.'
        : `Off: APP_ENV is ${e.APP_ENV}${devAuth ? ' and test sign-in (DEV_AUTH) is on' : ''}. Switch it last, once the rows above are green.`,
    vars: ['APP_ENV', 'DEV_AUTH'],
    required: true,
  })

  // Secrets made by hand
  const keys = [set(raw.ACCESS_KEY), set(raw.CRON_SECRET)]
  checks.push({
    id: 'secrets',
    title: 'Your own secret keys',
    status: keys.every(Boolean) ? 'ok' : 'missing',
    unlocks: 'ACCESS_KEY locks door codes and key instructions; CRON_SECRET lets only your scheduler run jobs.',
    now: keys.every(Boolean)
      ? 'Both set. Keep a copy of ACCESS_KEY somewhere safe: saved door codes cannot be read without it.'
      : `Missing ${['ACCESS_KEY', 'CRON_SECRET'].filter((_, i) => !keys[i]).join(' and ')}.`,
    vars: ['ACCESS_KEY', 'CRON_SECRET'],
    required: true,
  })

  // Admin alerts
  const alertEmail = set(raw.ADMIN_ALERT_EMAIL) || set(raw.ADMIN_EMAIL)
  const onCall = set(raw.ADMIN_ONCALL_PHONE)
  checks.push({
    id: 'alerts',
    title: 'Your alert inbox and on-call phone',
    status: alertEmail && onCall ? 'ok' : 'warning',
    unlocks: 'Where office alerts (failed payments, lost GPS, emergencies) reach you.',
    now: alertEmail && onCall ? 'Both set.' : `Missing ${[!alertEmail && 'ADMIN_ALERT_EMAIL', !onCall && 'ADMIN_ONCALL_PHONE'].filter(Boolean).join(' and ')}.`,
    vars: ['ADMIN_ALERT_EMAIL', 'ADMIN_ONCALL_PHONE'],
    required: false,
    test: onCall ? 'sms' : undefined,
  })

  // Scheduled jobs
  let runs: CronRun[] = []
  try {
    runs = await cronRuns()
  } catch {
    runs = []
  }
  const jobs = CRON_JOBS.map((j) => {
    const r = runs.find((x) => x.job === j.name)
    const last = r?.lastStartedAt ? new Date(r.lastStartedAt) : null
    const stale = !last || now.getTime() - last.getTime() > staleAfterMinutes(j.schedule) * 60_000
    return {
      job: j.name,
      words: j.words,
      schedule: j.schedule,
      lastStartedAt: last,
      lastOk: r?.lastOk ?? null,
      lastOkAt: r?.lastOkAt ?? null,
      lastError: r?.lastError ?? null,
      runs: r?.runs ?? 0,
      failures: r?.failures ?? 0,
      stale,
    }
  })
  const frequent = jobs.filter((j) => staleAfterMinutes(j.schedule) <= 60)
  const anyRun = jobs.some((j) => j.lastStartedAt)
  const staleFrequent = frequent.filter((j) => j.stale)
  const failing = jobs.filter((j) => j.lastOk === false)
  checks.push({
    id: 'jobs',
    title: 'Scheduled jobs',
    status: !anyRun ? 'missing' : staleFrequent.length || failing.length ? 'warning' : 'ok',
    unlocks: 'Sends queued emails and texts, bills weekly plans, and raises alerts. Without it, nothing goes out on its own.',
    now: !anyRun
      ? 'No job has run yet. The Render cron job calls /api/cron/tick every 5 minutes; check it is set up with the same CRON_SECRET.'
      : failing.length
        ? `Running, but ${failing.map((j) => j.job).join(', ')} failed last time. See the list below.`
        : staleFrequent.length
          ? `Running, but ${staleFrequent.map((j) => j.job).join(', ')} ${staleFrequent.length === 1 ? 'has' : 'have'} not run recently.`
          : 'Running on schedule.',
    vars: ['CRON_SECRET'],
    required: true,
  })

  // Legal pages
  const legal = await Promise.all(LEGAL_PAGES.map((s) => loadLegal(s, cfg)))
  const unreviewed = legal.filter((d) => !d.reviewed)
  checks.push({
    id: 'legal',
    title: 'Legal pages reviewed',
    status: unreviewed.length ? 'warning' : 'ok',
    unlocks: 'Removes the "Draft pending legal review" note from your terms, privacy, cancellation and walker pages.',
    now: unreviewed.length
      ? `${unreviewed.length} of ${legal.length} still marked as drafts: ${unreviewed.map((d) => d.title).join(', ')}. Have an attorney read them first.`
      : 'All reviewed.',
    vars: [],
    required: false,
  })

  // Demo data
  checks.push({
    id: 'demo',
    title: 'Demo data',
    status: testCopy || demo > 0 ? (prod ? 'warning' : 'info') : 'ok',
    unlocks: 'Real customers should never see demo walkers or households.',
    now:
      testCopy || demo > 0
        ? `${demo} demo or test account${demo === 1 ? '' : 's'} in this database. The production Supabase database starts empty, so this goes away at launch.`
        : 'None.',
    vars: [],
    required: false,
  })

  const counted = checks.filter((c) => c.status !== 'info')
  return {
    checks,
    ready: counted.filter((c) => c.status === 'ok').length,
    total: counted.length,
    blockers: productionProblems({ ...raw, APP_ENV: 'production' }),
    jobs,
  }
}
