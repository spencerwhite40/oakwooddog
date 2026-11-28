'use client'

import { useState, useTransition } from 'react'
import { formatCents } from '@opc/core'
import { Banner, Button, Modal, RadioGroup, TextArea, TextField, useToast } from '@opc/ui'
import { refundOrder } from '@/server/adminRefund'

/**
 * P-21 refund: an amount up to what is left, to the card (when the order was paid by card) or to account
 * credit, with a reason for the audit log. The server checks every cap again inside a locked transaction.
 */
export function RefundDialog({ orderId, refundableCents, cardRefundableCents }: { orderId: string; refundableCents: number; cardRefundableCents: number }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState(() => (refundableCents / 100).toFixed(2))
  const [destination, setDestination] = useState<'card' | 'credit'>(cardRefundableCents > 0 ? 'card' : 'credit')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const toast = useToast()
  if (refundableCents <= 0) return <p className="text-small text-secondary">Nothing left to refund on this order.</p>
  const close = () => {
    setOpen(false)
    setErrors({})
    setMessage(null)
  }
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Refund
      </Button>
      <Modal open={open} onClose={close} title="Refund this order" description={`Up to ${formatCents(refundableCents)} can be refunded.`}>
        <form
          className="flex flex-col gap-md"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            start(async () => {
              const r = await refundOrder({ orderId, amount, destination, reason })
              if (!r.ok) {
                setErrors(r.fields ?? {})
                setMessage(r.message)
                return
              }
              close()
              setReason('')
              toast.show(destination === 'card' ? 'Refund sent to the card' : 'Refund added as account credit', 'success')
            })
          }}
        >
          {message ? <Banner tone="error">{message}</Banner> : null}
          <TextField id="refund-amount" label="Amount in dollars" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} />
          <RadioGroup
            legend="Refund to"
            name="refund-destination"
            value={destination}
            onChange={(v) => setDestination(v as 'card' | 'credit')}
            error={errors.destination}
            options={[
              {
                value: 'card',
                label: 'The card that paid',
                help: cardRefundableCents > 0 ? `Up to ${formatCents(cardRefundableCents)}. Takes 5 to 10 days to show.` : 'Not available: no card payment left to refund.',
                disabled: cardRefundableCents <= 0,
              },
              { value: 'credit', label: 'Account credit', help: 'Shows in their account right away and pays for the next walk.' },
            ]}
          />
          <TextArea id="refund-reason" label="Reason" help="Kept in the audit log." required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
          <div className="flex flex-wrap justify-end gap-sm">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending}>
              Refund {formatCents(Math.round(Number(amount) * 100) || 0)}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  )
}
