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
    if (e.STRIPE_SECRET_KEY?.startsWith('sk_test_') === false && process.env.ALLOW_LIVE_STRIPE !== '1') {
      throw new Error('Live Stripe keys need ALLOW_LIVE_STRIPE=1 (launch checklist step)')
    }
  }
  cached = e
  return e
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
