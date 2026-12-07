import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { getSession } from './auth'
import { withService } from './db'
import { env, has } from './env'

/**
 * Bearer tokens for the walker phone app (WP-4.1). The app keeps the token in the phone's secure storage
 * and sends `Authorization: Bearer <token>` to /api/walker/**.
 *
 * - With Supabase Auth configured (SUPABASE_URL and SUPABASE_ANON_KEY), sign-in is Supabase email and
 *   password and the bearer is the Supabase access token, checked on every request with auth.getUser.
 *   This is production.
 * - Without it, and only while dev sign-in is on (DEV_AUTH=1, never in production), the server issues its
 *   own small signed token, like the dev cookie: `opcw1.<payload>.<hmac>` with the user id, purpose and
 *   expiry, signed with SESSION_SECRET. env() refuses DEV_AUTH in production, and these tokens are never
 *   accepted when APP_ENV is production, so production needs real Supabase auth (docs/decisions.md).
 */

export const APP_TOKEN_PREFIX = 'opcw1'
export const ACCESS_TTL_S = 7 * 24 * 3600
export const REFRESH_TTL_S = 60 * 24 * 3600

type Payload = { sub: string; typ: 'access' | 'refresh'; iat: number; exp: number }

export type AppSession = {
  userId: string
  firstName: string | null
  status: 'active' | 'pending' | 'deactivated'
  demo: boolean
}

export type Tokens = { accessToken: string; refreshToken: string; expiresAt: number }

export function appTokensAllowed(): boolean {
  const e = env()
  return e.DEV_AUTH === '1' && e.APP_ENV !== 'production'
}

/** Supabase in production; the dev token only where dev sign-in is allowed; otherwise nothing. */
export function appAuthMode(): 'supabase' | 'dev' | 'none' {
  if (has.supabaseAuth()) return 'supabase'
  if (appTokensAllowed()) return 'dev'
  return 'none'
}

function secret() {
  return env().SESSION_SECRET ?? 'dev-only-secret-not-for-production-use-000'
}
const mac = (body: string) => createHmac('sha256', secret()).update(`walker-app:${body}`).digest('base64url')

export function signAppToken(uid: string, typ: Payload['typ'], now = Date.now()): string {
  const iat = Math.floor(now / 1000)
  const body = Buffer.from(JSON.stringify({ sub: uid, typ, iat, exp: iat + (typ === 'access' ? ACCESS_TTL_S : REFRESH_TTL_S) } satisfies Payload)).toString('base64url')
  return `${APP_TOKEN_PREFIX}.${body}.${mac(body)}`
}

export function verifyAppToken(token: string, typ: Payload['typ'], now = Date.now()): string | null {
  if (!appTokensAllowed()) return null
  const [prefix, body, sig] = token.split('.')
  if (prefix !== APP_TOKEN_PREFIX || !body || !sig) return null
  const want = Buffer.from(mac(body))
  const got = Buffer.from(sig)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload
    if (p.typ !== typ || typeof p.sub !== 'string' || p.exp * 1000 <= now) return null
    return p.sub
  } catch {
    return null
  }
}

export function devTokens(uid: string, now = Date.now()): Tokens {
  return { accessToken: signAppToken(uid, 'access', now), refreshToken: signAppToken(uid, 'refresh', now), expiresAt: Math.floor(now / 1000) + ACCESS_TTL_S }
}

function supabaseClient() {
  const e = env()
  return createClient(e.SUPABASE_URL!, e.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
}

export function bearerOf(req: Request): string | null {
  const h = req.headers.get('authorization') ?? ''
  const m = /^Bearer\s+(\S+)$/i.exec(h)
  return m ? m[1]! : null
}

export async function userIdForToken(token: string): Promise<string | null> {
  if (token.startsWith(`${APP_TOKEN_PREFIX}.`)) return verifyAppToken(token, 'access')
  if (!has.supabaseAuth()) return null
  try {
    const { data, error } = await supabaseClient().auth.getUser(token)
    return error ? null : (data.user?.id ?? null)
  } catch {
    return null
  }
}

/** The walker behind this request's bearer token, or null. Owners and admins get null: the app is for walkers. */
export async function appSessionFor(uid: string): Promise<AppSession | null> {
  const row = await withService(
    async (c) =>
      (
        await c.query(
          `select p.id, p.role, p.status, p.first_name, p.deleted_at, coalesce(w.demo, false) as demo, w.user_id is not null as has_walker_profile
             from public.profiles p left join public.walker_profiles w on w.user_id = p.id where p.id = $1`,
          [uid],
        )
      ).rows[0],
  )
  if (!row || row.deleted_at) return null
  // The phone app is for walkers, including an admin who walks (solo launch).
  if (row.role !== 'walker' && !(row.role === 'admin' && row.has_walker_profile)) return null
  return { userId: row.id, firstName: row.first_name, status: row.status, demo: row.demo }
}

export async function appSession(req: Request): Promise<AppSession | null> {
  if (!has.db()) return null
  const token = bearerOf(req)
  if (!token) return sameOrigin(req) ? cookieSession() : null
  const uid = await userIdForToken(token)
  return uid ? appSessionFor(uid) : null
}

/**
 * The walker website runs a walk through the same JSON routes as the phone app, signed in with its
 * session cookie. A cookie rides along on cross-site requests too, so a cookie-signed request must come
 * from this site: the browser's Sec-Fetch-Site, or failing that the Origin header, must say so.
 */
function sameOrigin(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = req.headers.get('origin')
  if (!origin) return false
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  try {
    return !!host && new URL(origin).host === host
  } catch {
    return false
  }
}

async function cookieSession(): Promise<AppSession | null> {
  const s = await getSession().catch(() => null)
  return s ? appSessionFor(s.userId) : null
}

export type SignInResult = { ok: true; tokens: Tokens; session: AppSession } | { ok: false; code: string; message: string }

const WRONG = { ok: false as const, code: 'UNAUTHENTICATED', message: 'That email and password do not match.' }

export async function appSignIn(email: string, password: string): Promise<SignInResult> {
  const mode = appAuthMode()
  if (mode === 'none') return { ok: false, code: 'NOT_CONFIGURED', message: 'Sign-in is not available yet.' }
  let uid: string | null = null
  let tokens: Tokens | null = null
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient().auth.signInWithPassword({ email, password })
    if (error || !data.session || !data.user) return WRONG
    uid = data.user.id
    tokens = { accessToken: data.session.access_token, refreshToken: data.session.refresh_token, expiresAt: data.session.expires_at ?? 0 }
  } else {
    // Dev sign-in checks the email only, exactly like the web dev sign-in. Never on in production.
    uid = await withService(async (c) => (await c.query(`select id from auth.users where lower(email) = lower($1)`, [email])).rows[0]?.id ?? null)
    if (!uid) return WRONG
    tokens = devTokens(uid)
  }
  const session = await appSessionFor(uid!)
  if (!session) return { ok: false, code: 'FORBIDDEN', message: 'This app is for walkers. Owners can use the website.' }
  return { ok: true, tokens: tokens!, session }
}

export async function appRefresh(refreshToken: string): Promise<SignInResult> {
  const mode = appAuthMode()
  if (mode === 'none') return { ok: false, code: 'NOT_CONFIGURED', message: 'Sign-in is not available yet.' }
  let uid: string | null = null
  let tokens: Tokens | null = null
  if (refreshToken.startsWith(`${APP_TOKEN_PREFIX}.`)) {
    uid = verifyAppToken(refreshToken, 'refresh')
    if (uid) tokens = devTokens(uid)
  } else if (mode === 'supabase') {
    const { data, error } = await supabaseClient().auth.refreshSession({ refresh_token: refreshToken })
    if (!error && data.session && data.user) {
      uid = data.user.id
      tokens = { accessToken: data.session.access_token, refreshToken: data.session.refresh_token, expiresAt: data.session.expires_at ?? 0 }
    }
  }
  if (!uid || !tokens) return { ok: false, code: 'UNAUTHENTICATED', message: 'Sign in again.' }
  const session = await appSessionFor(uid)
  if (!session) return { ok: false, code: 'FORBIDDEN', message: 'This app is for walkers.' }
  return { ok: true, tokens, session }
}
