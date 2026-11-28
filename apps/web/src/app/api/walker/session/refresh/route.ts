import { refreshBody } from '@opc/core'
import { underLimit } from '@/lib/rateLimit'
import { failJson, okJson, readBody } from '@/lib/walkerHttp'
import { appRefresh } from '@/lib/walkerToken'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const b = await readBody(req, refreshBody)
  if (!b.ok) return b.res
  if (!(await underLimit('walker-refresh', b.data.refreshToken.slice(-24), 30, 900))) return failJson('RATE_LIMITED', 'Too many tries. Wait a few minutes.')
  try {
    const r = await appRefresh(b.data.refreshToken)
    if (!r.ok) return failJson(r.code, r.message)
    return okJson({ ...r.tokens, session: r.session })
  } catch (e) {
    console.error('[walker-api:refresh] failed', (e as Error).message)
    return failJson('INTERNAL', 'Something went wrong. Try again in a minute.')
  }
}
