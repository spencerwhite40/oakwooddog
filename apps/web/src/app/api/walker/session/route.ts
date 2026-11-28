import { signInBody } from '@opc/core'
import { underLimit } from '@/lib/rateLimit'
import { failJson, okJson, readBody } from '@/lib/walkerHttp'
import { appSession, appSignIn } from '@/lib/walkerToken'
import { removePushToken } from '@/lib/push'

export const dynamic = 'force-dynamic'

const ipOf = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown'

/** W-01 sign in. Ten tries per email and thirty per address in fifteen minutes. */
export async function POST(req: Request) {
  const b = await readBody(req, signInBody)
  if (!b.ok) return b.res
  if (!(await underLimit('walker-signin-email', b.data.email, 10, 900)) || !(await underLimit('walker-signin-ip', ipOf(req), 30, 900))) {
    return failJson('RATE_LIMITED', 'Too many tries. Wait a few minutes and try again.')
  }
  try {
    const r = await appSignIn(b.data.email, b.data.password)
    if (!r.ok) return failJson(r.code, r.message)
    return okJson({ ...r.tokens, session: r.session })
  } catch (e) {
    console.error('[walker-api:session] failed', (e as Error).message)
    return failJson('INTERNAL', 'Something went wrong. Try again in a minute.')
  }
}

/** Sign out: forget this phone's push token. The app also deletes its stored tokens. */
export async function DELETE(req: Request) {
  const s = await appSession(req)
  if (!s) return okJson({ signedOut: true })
  const token = new URL(req.url).searchParams.get('pushToken')
  if (token) await removePushToken(s.userId, token)
  return okJson({ signedOut: true })
}
