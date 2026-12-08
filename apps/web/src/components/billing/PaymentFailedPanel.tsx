'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { formatCents, formatClock } from '@opc/core'
import { Banner, Button, Modal, useToast } from '@opc/ui'
import { retryPaymentAction } from '@/app/app/billing/actions'
import { AddCardDialog } from './PaymentMethods'

export type FailedPayment = { id: string; description: string; amountCents: number; failureMessage: string | null; nextRetryAt: string | null }

const when = (iso: string) =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' }).format(new Date(iso))} at ${formatClock(new Date(iso), 'America/New_York')}`

/** P-29 Payment failed: what failed, Stripe's reason, and a way to fix it now. */
export function PaymentFailedPanel({ failed, paused, publishableKey }: { failed: FailedPayment[]; paused: boolean; publishableKey: string | null }) {
  const router = useRouter()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (failed.length === 0) return null
  const first = failed[0]!

  async function retry(id: string) {
    setPending(id)
    setError(null)
    const r = await retryPaymentAction({ orderId: id })
    setPending(null)
    if (!r.ok) return setError(r.message)
    toast.show(r.data.kind === 'nothing_left' ? 'Nothing is owed for that week now.' : 'Payment went through. Thank you.', 'success')
    setOpen(false)
    router.refresh()
  }

  return (
    <>
      <Banner
        tone="error"
        title={paused ? 'Your plan is paused' : 'A payment did not go through'}
        action={
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Fix payment
          </Button>
        }
      >
        {paused
          ? 'We tried your card three times. Update your card and try again to restart your walks.'
          : `${first.failureMessage ?? 'Your card was declined.'} ${first.nextRetryAt ? `We will try again ${when(first.nextRetryAt)}.` : ''}`}
      </Banner>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Payment failed"
        description="Update your card, then try the payment again."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false)
                setAdding(true)
              }}
            >
              Update card
            </Button>
            <Button onClick={() => retry(first.id)} loading={pending === first.id}>
              Try again
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-md">
          {error ? <Banner tone="error">{error}</Banner> : null}
          <ul className="flex flex-col gap-sm">
            {failed.map((f) => (
              <li key={f.id} className="flex flex-col">
                <span className="text-body font-bold">{f.description}</span>
                <span className="text-small text-secondary">
                  {formatCents(f.amountCents)}. {f.failureMessage ?? 'Your card was declined.'}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-small text-secondary">We only charge for visits still ahead. Visits that already passed are not charged.</p>
        </div>
      </Modal>
      <AddCardDialog
        open={adding}
        onClose={() => setAdding(false)}
        publishableKey={publishableKey}
        onSaved={() => {
          toast.show('Card saved. Now try the payment again.', 'success')
          router.refresh()
          setOpen(true)
        }}
      />
    </>
  )
}
