import { getConfig } from '@/lib/config'
import { failJson, okJson, walkerRoute } from '@/lib/walkerHttp'
import { meView } from '@/server/walkerApp'

export const dynamic = 'force-dynamic'

/** W-01 onboarding checklist and the walker's status. */
export async function GET(req: Request) {
  return walkerRoute(req, 'me', async (s) => {
    const me = await meView(s, await getConfig())
    return me ? okJson(me) : failJson('NOT_FOUND', 'We could not find your walker profile.')
  })
}
