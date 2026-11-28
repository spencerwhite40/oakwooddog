import { pushTokenBody } from '@opc/core'
import { registerPushToken, removePushToken } from '@/lib/push'
import { okJson, readBody, walkerRoute } from '@/lib/walkerHttp'

export const dynamic = 'force-dynamic'

/** WP-4.2: register this phone for push. */
export async function POST(req: Request) {
  return walkerRoute(req, 'push-token', async (s) => {
    const b = await readBody(req, pushTokenBody)
    if (!b.ok) return b.res
    await registerPushToken(s.userId, b.data.token, b.data.platform)
    return okJson({ registered: true })
  })
}

export async function DELETE(req: Request) {
  return walkerRoute(req, 'push-token', async (s) => {
    const b = await readBody(req, pushTokenBody.pick({ token: true }))
    if (!b.ok) return b.res
    await removePushToken(s.userId, b.data.token)
    return okJson({ removed: true })
  })
}
