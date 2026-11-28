import { createHash } from 'node:crypto'
import { IDEMPOTENCY_HEADER, idempotencyKey } from '@opc/core'
import { apiSession } from '@/lib/apiSession'
import { fileIncident } from '@/server/incidents'

export const dynamic = 'force-dynamic'

const STATUS: Record<string, number> = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, INVALID_INPUT: 400, RATE_LIMITED: 429 }

/**
 * WP-4.12 Report a problem, for the walker app. POST JSON (see reportInput in server/incidents.ts) with the
 * walker's session: the web cookie, or `Authorization: Bearer <access token>` from the app. A report the app
 * queued offline carries clientRef; sending it again returns the first report with duplicate: true.
 */
export async function POST(req: Request): Promise<Response> {
  const s = await apiSession(req)
  if (!s) return Response.json({ ok: false, code: 'UNAUTHENTICATED', message: 'Sign in first.' }, { status: 401 })
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return Response.json({ ok: false, code: 'INVALID_INPUT', message: 'Send the report as JSON.' }, { status: 400 })
  }
  // The app's offline queue sends an idempotency key; it stands in for clientRef (a UUID made from it), so a
  // resent report is filed once.
  const key = req.headers.get(IDEMPOTENCY_HEADER)
  if (body && typeof body === 'object' && key && idempotencyKey.safeParse(key).success && !(body as { clientRef?: unknown }).clientRef) {
    const h = createHash('sha256').update(`${s.userId}:${key}`).digest('hex')
    ;(body as { clientRef?: string }).clientRef = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
  }
  try {
    const r = await fileIncident(s, body)
    if (!r.ok) return Response.json(r, { status: STATUS[r.code] ?? 400 })
    const data = { incident_id: r.incidentId, duplicate: r.duplicate, released: r.released }
    return Response.json({ ok: true, data, incidentId: r.incidentId, duplicate: r.duplicate, released: r.released }, { status: r.duplicate ? 200 : 201 })
  } catch (e) {
    console.error('[api:incidents] failed', (e as Error).message)
    return Response.json({ ok: false, code: 'INTERNAL', message: 'We could not send the report. Call us if this is an emergency.' }, { status: 500 })
  }
}
