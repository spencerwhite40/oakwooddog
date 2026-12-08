import 'server-only'
import { env, has } from '@/lib/env'
import { adminAlertAddress, sendMail } from '@/lib/mail'
import { normalizePhone, sendSms } from '@/lib/sms'

/**
 * The Go-live page's "Send test" and "Check connection" buttons. Each answers in plain words and never
 * repeats a key back. `fetcher` is for tests.
 */
export type TestResult = { ok: boolean; message: string }

/** The events the site acts on (src/server/payments.ts). The guide tells you to select these in Stripe. */
export const STRIPE_EVENTS = ['payment_intent.succeeded', 'payment_intent.payment_failed', 'charge.refunded', 'setup_intent.succeeded', 'account.updated'] as const

export const stripeWebhookUrl = () => `${env().SITE_URL.replace(/\/$/, '')}/api/stripe/webhook`

export async function goLiveTest(kind: string, who: { adminEmail: string | null }, fetcher: typeof fetch = fetch): Promise<TestResult> {
  try {
    switch (kind) {
      case 'email':
        return await testEmail(who.adminEmail)
      case 'sms':
        return await testSms()
      case 'stripe':
        return await testStripe(fetcher)
      case 'supabase':
        return await testSupabase(fetcher)
      case 'mapbox':
        return await testMapbox(fetcher)
      default:
        return { ok: false, message: 'Unknown test.' }
    }
  } catch (e) {
    console.error(`[golive] ${kind} test failed`, (e as Error).message)
    return { ok: false, message: 'The test could not run. Check the server log for details.' }
  }
}

async function testEmail(adminEmail: string | null): Promise<TestResult> {
  const to = adminAlertAddress() ?? adminEmail
  if (!to) return { ok: false, message: 'There is no address to send to. Set ADMIN_ALERT_EMAIL.' }
  const r = await sendMail({
    to,
    subject: 'Test email from your Go-live page',
    text: 'This is a test from the Go-live page. If you are reading it in your inbox, email is working.',
    tag: 'golive_test',
  })
  if (!has.mail()) return { ok: false, message: 'Email is not connected yet: the test stayed in the test outbox. Add RESEND_API_KEY and MAIL_FROM.' }
  return r.ok
    ? { ok: true, message: `Sent to ${to}. Check that inbox (and its spam folder).` }
    : { ok: false, message: 'Resend refused the email. Check RESEND_API_KEY, and that the domain in MAIL_FROM is verified in Resend.' }
}

async function testSms(): Promise<TestResult> {
  const phone = env().ADMIN_ONCALL_PHONE
  const to = normalizePhone(phone)
  if (!phone) return { ok: false, message: 'Set ADMIN_ONCALL_PHONE to your mobile number first.' }
  if (!to) return { ok: false, message: 'ADMIN_ONCALL_PHONE is not a phone number. Use 10 digits, for example 9375550123.' }
  const r = await sendSms({ to, body: 'Test text from your Go-live page. Texts are working.', tag: 'golive_test' })
  if (!has.sms()) return { ok: false, message: 'Texts are not connected yet: the test stayed in the test outbox. Add the three TWILIO_ settings.' }
  return r.ok
    ? { ok: true, message: `Sent to the phone ending in ${to.slice(-4)}.` }
    : { ok: false, message: 'Twilio refused the text. Check the account SID and token, that TWILIO_FROM is your Twilio number, and that US texting registration is approved.' }
}

async function testStripe(fetcher: typeof fetch): Promise<TestResult> {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) return { ok: false, message: 'Add STRIPE_SECRET_KEY first.' }
  const get = (path: string) => fetcher(`https://api.stripe.com/v1/${path}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) })
  const acct = await get('account')
  if (acct.status === 401) return { ok: false, message: 'Stripe did not accept STRIPE_SECRET_KEY. Copy the secret key again from Stripe, Developers, API keys.' }
  if (!acct.ok) return { ok: false, message: `Stripe answered with an error (${acct.status}). Try again in a minute.` }
  const a = (await acct.json()) as { charges_enabled?: boolean; settings?: { dashboard?: { display_name?: string } } }
  const mode = /_live_/.test(key) ? 'live' : 'test'
  const notes: string[] = [`Connected to ${a.settings?.dashboard?.display_name ?? 'your Stripe account'} in ${mode} mode.`]
  if (mode === 'live' && a.charges_enabled === false) notes.push('Stripe has not turned on live charges yet: finish the account details in Stripe.')

  const hooks = await get('webhook_endpoints?limit=100')
  if (hooks.ok) {
    const list = ((await hooks.json()) as { data?: { url: string; status: string; enabled_events: string[] }[] }).data ?? []
    const url = stripeWebhookUrl()
    const mine = list.find((h) => h.url === url)
    if (!mine) {
      notes.push(`No webhook goes to ${url} yet. Add it in Stripe, Developers, Webhooks.`)
      return { ok: false, message: notes.join(' ') }
    }
    const all = mine.enabled_events.includes('*')
    const missing = all ? [] : STRIPE_EVENTS.filter((ev) => ev !== 'account.updated' && !mine.enabled_events.includes(ev))
    if (mine.status !== 'enabled') notes.push('The webhook is turned off in Stripe.')
    if (missing.length) notes.push(`The webhook is missing these events: ${missing.join(', ')}.`)
    if (!process.env.STRIPE_WEBHOOK_SECRET) notes.push('Copy its signing secret (whsec_...) into STRIPE_WEBHOOK_SECRET.')
    if (mine.status !== 'enabled' || missing.length || !process.env.STRIPE_WEBHOOK_SECRET) return { ok: false, message: notes.join(' ') }
    notes.push('The webhook is set up.')
  }
  return { ok: true, message: notes.join(' ') }
}

async function testSupabase(fetcher: typeof fetch): Promise<TestResult> {
  const e = env()
  if (!e.SUPABASE_URL || !e.SUPABASE_ANON_KEY) return { ok: false, message: 'Add SUPABASE_URL and SUPABASE_ANON_KEY first.' }
  const res = await fetcher(`${e.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/settings`, { headers: { apikey: e.SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(10_000) })
  if (res.status === 401 || res.status === 403) return { ok: false, message: 'Supabase did not accept SUPABASE_ANON_KEY. Copy the anon (public) key again from Project Settings, API.' }
  if (!res.ok) return { ok: false, message: `Supabase could not be reached (${res.status}). Check SUPABASE_URL.` }
  const s = (await res.json()) as { external?: { email?: boolean }; mailer_autoconfirm?: boolean }
  const notes = ['Sign-in is reachable.']
  if (s.external?.email === false) notes.push('Email sign-in is turned off in Supabase: turn it on in Authentication, Providers.')
  if (s.mailer_autoconfirm) notes.push('Email confirmation is off: turn on "Confirm email" so new accounts prove their address.')
  if (!e.SUPABASE_SERVICE_ROLE_KEY) notes.push('SUPABASE_SERVICE_ROLE_KEY is still missing, so photos cannot be stored.')
  return { ok: notes.length === 1, message: notes.join(' ') }
}

async function testMapbox(fetcher: typeof fetch): Promise<TestResult> {
  const token = env().MAPBOX_TOKEN
  if (!token) return { ok: false, message: 'Add MAPBOX_TOKEN first.' }
  const res = await fetcher(`https://api.mapbox.com/geocoding/v5/mapbox.places/Oakwood%20Ohio.json?limit=1&access_token=${encodeURIComponent(token)}`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (res.status === 401 || res.status === 403) return { ok: false, message: 'Mapbox did not accept MAPBOX_TOKEN.' }
  return res.ok ? { ok: true, message: 'Maps are connected.' } : { ok: false, message: `Mapbox answered with an error (${res.status}).` }
}
