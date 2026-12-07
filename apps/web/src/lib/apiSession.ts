import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { getSession, verifyDev, devAuthOn, type Session } from './auth'
import { env, has } from './env'
import { withService } from './db'
import { userIdForToken } from './walkerToken'

/**
 * The signed-in user for an API route. The web app sends its session cookie; the walker app sends
 * `Authorization: Bearer <access token>`: a Supabase access token in production, or a dev session token
 * (the same signed value as the dev cookie) when DEV_AUTH is on outside production.
 */
export async function apiSession(req: Request): Promise<Session | null> {
  const auth = req.headers.get('authorization') ?? ''
  const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim()
  if (!bearer) return getSession()
  if (!has.db()) return null
  let uid: string | null = null
  if (devAuthOn()) uid = verifyDev(bearer)
  if (!uid && has.supabaseAuth()) {
    const e = env()
    const client = createClient(e.SUPABASE_URL!, e.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data } = await client.auth.getUser(bearer)
    uid = data.user?.id ?? null
  }
  // The walker app's own token (or a Supabase access token), as the /api/walker routes accept it.
  if (!uid) uid = await userIdForToken(bearer)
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
