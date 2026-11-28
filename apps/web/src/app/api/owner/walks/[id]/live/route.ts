import { getSession } from '@/lib/auth'
import { liveData } from '@/server/ownerWalks'

export const dynamic = 'force-dynamic'

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/**
 * O-04 polling (WP-5.1). Owner-scoped: the walk must belong to the signed-in owner's household, read under
 * row-level security, or the answer is 404. `since` returns only newer route points; the latest position
 * always comes back so the page can show its age. No outside map service is called.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await getSession()
  if (!s) return json(401, { error: 'Sign in to follow this walk.' })
  if (s.role !== 'owner') return json(404, { error: 'Not found' })
  const { id } = await ctx.params
  const since = new URL(req.url).searchParams.get('since')
  const d = await liveData(s, id, since)
  if (!d) return json(404, { error: 'Not found' })
  return json(200, d)
}
