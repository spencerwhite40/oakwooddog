import 'server-only'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createServerClient } from '@supabase/ssr'
import { env, has } from './env'
import { db, withService } from './db'

export type Role = 'owner' | 'walker' | 'admin'
export type Session = {
  userId: string
  role: Role
  status: 'active' | 'pending' | 'deactivated'
  firstName: string | null
  email: string | null
  /** Takes walks: a walker, or an admin with a walker profile (the business owner at a solo launch). */
  walks?: boolean
}

/** Whether this session takes walks. Sessions built without the flag (tests, older callers) go by role. */
export function takesWalks(s: Pick<Session, 'role' | 'walks'>): boolean {
  return s.walks ?? s.role === 'walker'
}

/**
 * Two ways to sign in:
 * - Supabase Auth (email and password) when SUPABASE_URL and SUPABASE_ANON_KEY are set. This is production.
 * - Dev sign-in when DEV_AUTH=1 and APP_ENV is not production: a signed cookie naming a local user, so the
 *   whole app runs and is tested without a Supabase project. env() refuses DEV_AUTH in production.
 */
export const DEV_COOKIE = 'opc_dev_session'

function devSecret() {
  return env().SESSION_SECRET ?? 'dev-only-secret-not-for-production-use-000'
}
export function devAuthOn() {
  const e = env()
  return e.DEV_AUTH === '1' && e.APP_ENV !== 'production'
}
export function signDev(uid: string) {
  return `${uid}.${createHmac('sha256', devSecret()).update(uid).digest('base64url')}`
}
export function verifyDev(token: string | undefined): string | null {
  if (!token) return null
  const [uid, sig] = token.split('.')
  if (!uid || !sig) return null
  const want = createHmac('sha256', devSecret()).update(uid).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b) ? uid : null
}

export async function supabase() {
  const store = await cookies()
  const e = env()
  return createServerClient(e.SUPABASE_URL!, e.SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options)
        } catch {
          // Called from a server component; the proxy refreshes the session instead.
        }
      },
    },
  })
}

async function currentUserId(): Promise<string | null> {
  if (devAuthOn()) {
    const uid = verifyDev((await cookies()).get(DEV_COOKIE)?.value)
    if (uid) return uid
  }
  if (has.supabaseAuth()) {
    const { data } = await (await supabase()).auth.getUser()
    return data.user?.id ?? null
  }
  return null
}

export async function getSession(): Promise<Session | null> {
  if (!has.db()) return null
  const uid = await currentUserId()
  if (!uid) return null
  const row = await withService(
    async (c) =>
      (
        await c.query(
          `select p.id, p.role, p.status, p.first_name, p.email, p.deleted_at, w.user_id is not null as has_walker_profile
             from public.profiles p left join public.walker_profiles w on w.user_id = p.id where p.id = $1`,
          [uid],
        )
      ).rows[0],
  )
  if (!row || row.deleted_at) return null
  return {
    userId: row.id,
    role: row.role,
    status: row.status,
    firstName: row.first_name,
    email: row.email,
    walks: row.role === 'walker' || (row.role === 'admin' && row.has_walker_profile === true),
  }
}

export function homeFor(role: Role) {
  return role === 'admin' ? '/admin' : role === 'walker' ? '/walker' : '/app'
}

/** For layouts and server actions: the signed-in user with one of these roles, or a redirect. */
export async function requireRole(...roles: Role[]): Promise<Session> {
  const s = await getSession()
  if (!s) redirect(roles.length === 1 && roles[0] === 'admin' ? '/admin/signin' : '/signin')
  // An admin who walks may use the walker pages as well as the console.
  const allowed = roles.includes(s.role) || (roles.includes('walker') && takesWalks(s))
  if (!allowed) redirect(homeFor(s.role))
  if (s.status === 'deactivated' && s.role !== 'walker') redirect('/signin?reason=deactivated')
  return s
}

/**
 * Admin pages: an admin session, and with Supabase Auth a second factor (A-12; decision recorded in
 * docs/decisions.md: required for every admin). Dev sign-in has no second factor and never runs in production.
 */
export async function requireAdmin(): Promise<Session> {
  const s = await requireRole('admin')
  if (has.supabaseAuth()) {
    const { data } = await (await supabase()).auth.mfa.getAuthenticatorAssuranceLevel()
    if (data?.currentLevel !== 'aal2') redirect('/admin/mfa')
  }
  return s
}

// ---------- sign up, sign in, sign out ----------

export type AuthResult = { ok: true; role: Role } | { ok: false; message: string }

export async function signUp(input: { email: string; password: string; role: 'owner' | 'walker'; firstName: string; lastName: string; phone?: string }): Promise<AuthResult> {
  const meta = { role: input.role, first_name: input.firstName, last_name: input.lastName, phone: input.phone ?? '' }
  if (has.supabaseAuth()) {
    const { error } = await (await supabase()).auth.signUp({
      email: input.email,
      password: input.password,
      options: { data: meta, emailRedirectTo: `${env().SITE_URL}/auth/callback` },
    })
    if (error) return { ok: false, message: friendlyAuthError(error.message) }
    return { ok: true, role: input.role }
  }
  if (devAuthOn()) {
    const id = randomUUID()
    const exists = await withService(async (c) => (await c.query(`select 1 from auth.users where lower(email) = lower($1)`, [input.email])).rowCount)
    if (exists) return { ok: false, message: 'An account with this email already exists. Sign in instead.' }
    // Local dev sign-in only: the stand-in auth.users table is written by the database owner, as seedAdmin
    // and the invite page do (the service role may only read it).
    await db().query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, input.email, meta])
    await setDevCookie(id)
    await markSignedIn(id)
    return { ok: true, role: input.role }
  }
  return { ok: false, message: 'Sign-up is not available yet.' }
}

export async function signIn(email: string, password: string): Promise<AuthResult> {
  if (has.supabaseAuth()) {
    const { data, error } = await (await supabase()).auth.signInWithPassword({ email, password })
    if (error || !data.user) return { ok: false, message: 'That email and password do not match.' }
    const role = await roleOf(data.user.id)
    if (role) await markSignedIn(data.user.id)
    return role ? { ok: true, role } : { ok: false, message: 'That email and password do not match.' }
  }
  if (devAuthOn()) {
    // Dev sign-in checks the email only. Never enabled in production.
    const row = await withService(async (c) => (await c.query(`select id from auth.users where lower(email) = lower($1)`, [email])).rows[0])
    if (!row) return { ok: false, message: 'That email and password do not match.' }
    await setDevCookie(row.id)
    const role = await roleOf(row.id)
    if (role) await markSignedIn(row.id)
    return role ? { ok: true, role } : { ok: false, message: 'That email and password do not match.' }
  }
  return { ok: false, message: 'Sign-in is not available yet.' }
}

export async function signOut() {
  const store = await cookies()
  store.delete(DEV_COOKIE)
  if (has.supabaseAuth()) await (await supabase()).auth.signOut()
}

export async function setDevCookie(uid: string) {
  ;(await cookies()).set(DEV_COOKIE, signDev(uid), { httpOnly: true, sameSite: 'lax', path: '/', secure: env().SITE_URL.startsWith('https') })
}

/**
 * Records a fresh sign-in. Closing an account (P-18) asks for one within the last 15 minutes, since dev
 * sign-in has no password to re-enter and Supabase keeps no sign-in time this app can read in tests.
 */
export async function markSignedIn(uid: string): Promise<void> {
  await withService((c) => c.query(`update public.profiles set last_sign_in_at = now() where id = $1`, [uid]))
}

async function roleOf(uid: string): Promise<Role | null> {
  return withService(async (c) => (await c.query(`select role from public.profiles where id = $1`, [uid])).rows[0]?.role ?? null)
}

function friendlyAuthError(msg: string) {
  if (/already registered/i.test(msg)) return 'An account with this email already exists. Sign in instead.'
  if (/password/i.test(msg)) return 'Use a password of at least 12 characters.'
  return 'We could not create the account. Try again in a minute.'
}
