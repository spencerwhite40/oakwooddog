'use server'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { underLimit } from '@/lib/rateLimit'
import { activeFake } from '@/lib/stripe'
import { startPayoutOnboarding } from '@/lib/walkerPayout'
import { processStripeEvent } from '@/server/payments'

/** WP-6.1: the walker's "Set up payouts" button sends them to Stripe's hosted onboarding. */
export async function startPayoutSetupAction(): Promise<void> {
  const s = await requireRole('walker')
  if (!(await underLimit('walker-payout-setup', s.userId, 10, 600))) redirect('/walker/payout?error=busy')
  const r = await startPayoutOnboarding(s.userId)
  if (!r.ok) redirect('/walker/payout?error=profile')
  redirect(r.url)
}

const testShape = z.object({ account: z.string().min(6).max(80), outcome: z.enum(['complete', 'incomplete']) })

/**
 * The fake's stand-in for Stripe's onboarding form, for local runs with no Stripe key. Refused with a real
 * key. It finishes the test account and delivers the account.updated event the way the webhook would.
 */
export async function finishTestOnboardingAction(fd: FormData): Promise<void> {
  const s = await requireRole('walker')
  const fake = activeFake()
  if (!fake) redirect('/walker/payout')
  const v = testShape.safeParse({ account: fd.get('account'), outcome: fd.get('outcome') })
  if (!v.success) redirect('/walker/payout?error=test')
  const mine = await withUser(s.userId, async (c) => {
    const r = (await c.query(`select stripe_connect_id from public.walker_profiles where user_id = $1`, [s.userId])).rows[0]
    return r?.stripe_connect_id === v.data.account
  })
  if (!mine) redirect('/walker/payout?error=test')
  const ev = fake.completeOnboarding(v.data.account, v.data.outcome === 'complete')
  const { body } = fake.signed(ev)
  await processStripeEvent(ev, createHash('sha256').update(body).digest('hex'))
  revalidatePath('/walker', 'layout')
  redirect('/walker/payout?return=1')
}
