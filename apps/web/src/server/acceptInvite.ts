import 'server-only'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { devAuthOn, getSession, setDevCookie, supabase } from '@/lib/auth'
import { db, rpc, withService } from '@/lib/db'
import { env, has } from '@/lib/env'
import type { AdminRole } from './adminRecordsTypes'
import { hashInviteToken } from './invites'

/**
 * A-13 accept invite. The token in the link is checked against its hash; the role comes from the invite row and
 * is never taken from the form. A new account is created for the invited email (Supabase Auth with the service
 * key in production, the local dev user table otherwise), then system_accept_invite sets the role.
 */

export type InviteView =
  | { state: 'open'; email: string; role: 'admin' | 'walker'; adminRole: AdminRole | null; inviter: string | null; expiresAt: string; signedInAs: string | null }
  | { state: 'used' | 'expired' | 'invalid' }

const TOKEN = /^[A-Za-z0-9_-]{20,100}$/

export async function loadInvite(token: string): Promise<InviteView> {
  if (!TOKEN.test(token)) return { state: 'invalid' }
  // Service role: the visitor is not signed in yet, and invites are admin-only rows.
  const i = await withService(
    async (c) =>
      (
        await c.query(
          `select i.email, i.role::text, i.admin_role::text, i.expires_at, i.accepted_at, i.revoked_at,
                  nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as inviter
             from public.invites i left join public.profiles p on p.id = i.invited_by where i.token_hash = $1`,
          [hashInviteToken(token)],
        )
      ).rows[0],
  )
  if (!i || i.revoked_at) return { state: 'invalid' }
  if (i.accepted_at) return { state: 'used' }
  if (new Date(i.expires_at).getTime() <= Date.now()) return { state: 'expired' }
  const s = await getSession()
  return {
    state: 'open',
    email: i.email,
    role: i.role,
    adminRole: i.admin_role,
    inviter: i.inviter,
    expiresAt: new Date(i.expires_at).toISOString(),
    signedInAs: s?.email ?? null,
  }
}

export type AcceptInput = { token: string; firstName: string; lastName: string; password: string }
export type AcceptOutcome = { ok: true; role: 'admin' | 'walker'; home: string } | { ok: false; message: string; field?: string }

async function createAccount(email: string, a: AcceptInput, metaRole: 'walker' | 'owner'): Promise<{ id: string } | { error: string }> {
  const meta = { role: metaRole, first_name: a.firstName, last_name: a.lastName }
  if (has.supabaseAuth()) {
    const key = env().SUPABASE_SERVICE_ROLE_KEY
    if (!key) return { error: 'Accounts cannot be created here yet. Ask the person who invited you.' }
    const admin = createClient(env().SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await admin.auth.admin.createUser({ email, password: a.password, email_confirm: true, user_metadata: meta })
    if (error || !data.user) return { error: 'We could not create the account. Try again in a minute.' }
    const signed = await (await supabase()).auth.signInWithPassword({ email, password: a.password })
    if (signed.error) return { error: 'Your account is ready. Sign in to continue.' }
    return { id: data.user.id }
  }
  if (devAuthOn()) {
    const id = randomUUID()
    // Local dev sign-in only: the stand-in auth.users table is written by the database owner, as seedAdmin does
    // (the service role may only read it).
    await db().query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, meta])
    return { id }
  }
  return { error: 'Accounts cannot be created here yet.' }
}

export async function acceptInvite(a: AcceptInput): Promise<AcceptOutcome> {
  const view = await loadInvite(a.token)
  if (view.state !== 'open') return { ok: false, message: view.state === 'expired' ? 'This invite link has expired. Ask for a new one.' : 'This invite link is not valid.' }
  const s = await getSession()
  let uid: string
  let created = false
  if (s && s.email && s.email.toLowerCase() === view.email.toLowerCase()) {
    uid = s.userId
  } else {
    if (s) return { ok: false, message: `This invite is for ${view.email}. Sign out first, then open the link again.` }
    const exists = await withService(async (c) => (await c.query(`select 1 from auth.users where lower(email) = lower($1)`, [view.email])).rowCount)
    if (exists) return { ok: false, message: `An account with ${view.email} already exists. Sign in with it, then open this link again.` }
    if (!a.firstName) return { ok: false, message: 'Enter your first name.', field: 'firstName' }
    if (!a.lastName) return { ok: false, message: 'Enter your last name.', field: 'lastName' }
    if (has.supabaseAuth() && a.password.length < 12) return { ok: false, message: 'Use at least 12 characters for your password.', field: 'password' }
    const made = await createAccount(view.email, a, view.role === 'walker' ? 'walker' : 'owner')
    if ('error' in made) return { ok: false, message: made.error }
    uid = made.id
    created = true
  }
  const r = await withService((c) => rpc<{ role: 'admin' | 'walker' }>(c, 'system_accept_invite', [hashInviteToken(a.token), uid]))
  if (!r.ok) return { ok: false, message: r.message }
  if (created && !has.supabaseAuth()) await setDevCookie(uid)
  const home = r.data.role === 'admin' ? (has.supabaseAuth() ? '/admin/mfa' : '/admin') : '/walker'
  return { ok: true, role: r.data.role, home }
}
