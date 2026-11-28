import { createHash } from 'node:crypto'
import { constructEvent, webhookSecret, type StripeEvent } from '@/lib/stripe'
import { recordWebhookFailure } from '@/lib/alerts'
import { processStripeEvent } from '@/server/payments'

/**
 * WP-2.9 Stripe webhooks. The signature is checked on the raw body; a bad or missing signature is a 400.
 * Each event is recorded in webhook_events before it runs, so a replay does nothing.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BODY = 512 * 1024

export async function POST(req: Request): Promise<Response> {
  const secret = webhookSecret()
  if (!secret) {
    console.error('[stripe webhook] STRIPE_WEBHOOK_SECRET is not set')
    return Response.json({ error: 'not configured' }, { status: 503 })
  }
  const body = await req.text()
  if (body.length > MAX_BODY) return Response.json({ error: 'too large' }, { status: 413 })
  let event: StripeEvent
  try {
    event = constructEvent(body, req.headers.get('stripe-signature'), secret)
  } catch {
    return Response.json({ error: 'bad signature' }, { status: 400 })
  }
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') return Response.json({ error: 'bad event' }, { status: 400 })
  try {
    const r = await processStripeEvent(event, createHash('sha256').update(body).digest('hex'))
    return Response.json({ received: true, duplicate: r.duplicate, handled: r.handled })
  } catch (e) {
    // A 500 makes Stripe send it again later; the event row rolled back with the failed transaction.
    console.error('[stripe webhook] failed', event.type, (e as Error).message)
    // WP-6.7: tell the admin once per event. Signature failures are not alerted: anyone can send those.
    await recordWebhookFailure(event.id, event.type, (e as Error).message)
    return Response.json({ error: 'failed' }, { status: 500 })
  }
}
