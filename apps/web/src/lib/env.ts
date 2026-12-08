import 'server-only'
import { z } from 'zod'

/**
 * Server environment. Every outside service is optional so the app runs locally with none of them:
 * without a key, mail goes to the dev outbox, geocoding is skipped (admin reviews the address),
 * payments refuse with a clear message, and SMS falls back to email. See .env.example.
 */
const schema = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  SITE_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().optional(),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  DEV_AUTH: z.enum(['0', '1']).default('0'),
  SESSION_SECRET: z.string().min(32).optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  ADMIN_ALERT_EMAIL: z.string().email().optional(),
  ADMIN_ONCALL_PHONE: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().default('Oakwood Pet Care <hello@example.com>'),
  MAPBOX_TOKEN: z.string().optional(),
  MAPBOX_PUBLIC_TOKEN: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_CONNECT_CLIENT_ID: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().optional(),
  EXPO_ACCESS_TOKEN: z.string().optional(),
  ACCESS_KEY: z.string().optional(),
  ACCESS_KEY_ID: z.string().optional(),
  ACCESS_KEYS_OLD: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  ANALYTICS_ID: z.string().optional(),
  SENTRY_DSN_WEB: z.string().optional(),
})

export type Env = z.infer<typeof schema>

let cached: Env | undefined
export function env(): Env {
  if (cached) return cached
  const e = schema.parse(process.env)
  if (e.APP_ENV === 'production') {
    if (e.DEV_AUTH === '1') throw new Error('DEV_AUTH must be off in production')
    const testKey = e.STRIPE_SECRET_KEY ? /^(sk|rk)_test_/.test(e.STRIPE_SECRET_KEY) : true
    if (!testKey && process.env.ALLOW_LIVE_STRIPE !== '1') {
      throw new Error('Live Stripe keys need ALLOW_LIVE_STRIPE=1 (launch checklist step)')
    }
  }
  cached = e
  return e
}

/**
 * Settings production cannot run without, checked once when the server starts (src/instrumentation.ts) so a
 * missing one stops the deploy with its name in the log instead of failing one request at a time.
 * Everything else is optional and degrades on its own: texts fall back to email, maps to straight lines,
 * push to nothing. The admin Go-live page shows both lists.
 */
export const REQUIRED_IN_PRODUCTION: readonly { keys: readonly string[]; why: string }[] = [
  { keys: ['DATABASE_URL'], why: 'the database' },
  { keys: ['SITE_URL'], why: 'links in emails and the Stripe return pages' },
  { keys: ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'], why: 'sign-in and file storage' },
  { keys: ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET'], why: 'card payments' },
  { keys: ['RESEND_API_KEY', 'MAIL_FROM'], why: 'booking emails and receipts' },
  { keys: ['ACCESS_KEY'], why: 'encrypting door codes and key instructions' },
  { keys: ['CRON_SECRET'], why: 'scheduled jobs' },
]

/** Problems that keep production from starting, in plain words naming each setting. Empty when ready. */
export function productionProblems(src: Record<string, string | undefined> = process.env): string[] {
  if (src.APP_ENV !== 'production') return []
  const out: string[] = []
  for (const r of REQUIRED_IN_PRODUCTION) {
    const missing = r.keys.filter((k) => !src[k]?.trim())
    if (missing.length) out.push(`${missing.join(', ')} (needed for ${r.why})`)
  }
  if (src.DEV_AUTH === '1') out.push('DEV_AUTH must be removed (test sign-in without a password)')
  if (src.SITE_URL && !/^https:\/\//.test(src.SITE_URL)) out.push('SITE_URL must start with https://')
  if (src.MAIL_FROM && /example\.(com|test)/i.test(src.MAIL_FROM)) out.push('MAIL_FROM still uses the example address')
  if (src.SESSION_SECRET !== undefined && src.SESSION_SECRET.length < 32) out.push('SESSION_SECRET must be at least 32 characters')
  if (src.CRON_SECRET !== undefined && src.CRON_SECRET.length > 0 && src.CRON_SECRET.length < 24) out.push('CRON_SECRET must be at least 24 characters')
  const sk = src.STRIPE_SECRET_KEY ?? ''
  if (sk && !/^(sk|rk)_(test|live)_/.test(sk)) out.push('STRIPE_SECRET_KEY does not look like a Stripe secret key (sk_test_... or sk_live_...)')
  if (sk && /_live_/.test(sk) && src.ALLOW_LIVE_STRIPE !== '1') out.push('STRIPE_SECRET_KEY is a live key: also set ALLOW_LIVE_STRIPE=1 on launch day')
  if (src.STRIPE_WEBHOOK_SECRET && !src.STRIPE_WEBHOOK_SECRET.startsWith('whsec_')) out.push('STRIPE_WEBHOOK_SECRET should start with whsec_')
  return out
}

/** For tests. */
export function resetEnv() {
  cached = undefined
}

export const has = {
  db: () => Boolean(env().DATABASE_URL),
  supabaseAuth: () => Boolean(env().SUPABASE_URL && env().SUPABASE_ANON_KEY),
  mail: () => Boolean(env().RESEND_API_KEY),
  geocoding: () => Boolean(env().MAPBOX_TOKEN),
  stripe: () => Boolean(env().STRIPE_SECRET_KEY),
  sms: () => Boolean(env().TWILIO_ACCOUNT_SID && env().TWILIO_AUTH_TOKEN && env().TWILIO_FROM),
}
