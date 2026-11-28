'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Badge, Banner, Button, Card, Modal, useToast } from '@opc/ui'
import type { CardSummary } from '@/lib/stripe'
import { makeDefaultCardAction, removeCardAction } from '@/app/app/billing/actions'
import { CardForm } from './CardForm'

const brandName = (b: string) => (b === 'amex' ? 'American Express' : b.charAt(0).toUpperCase() + b.slice(1))
export const cardWords = (c: Pick<CardSummary, 'brand' | 'last4'>) => `${brandName(c.brand)} ending in ${c.last4}`
const expiry = (c: CardSummary) => `Expires ${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`

/** P-05 Payment method: add a card in a dialog. */
export function AddCardDialog({
  open,
  onClose,
  onSaved,
  publishableKey,
  askDefault,
}: {
  open: boolean
  onClose: () => void
  onSaved: (card: CardSummary) => void
  publishableKey: string | null
  askDefault?: boolean
}) {
  return (
    <Modal open={open} onClose={onClose} title="Add a card" description="Your card is kept by Stripe. We never see the full number.">
      {open ? (
        <CardForm
          publishableKey={publishableKey}
          askDefault={askDefault}
          onSaved={(c) => {
            onSaved(c)
            onClose()
          }}
        />
      ) : null}
    </Modal>
  )
}

/** O-12 cards section: the default card, others, and P-05 to add one. */
export function PaymentMethods({ cards, publishableKey }: { cards: CardSummary[]; publishableKey: string | null }) {
  const router = useRouter()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(id: string, fn: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>, done: string) {
    setBusy(id)
    setError(null)
    const r = await fn(id)
    setBusy(null)
    if (!r.ok) return setError(r.message)
    toast.show(done, 'success')
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-sm">
      {error ? <Banner tone="error">{error}</Banner> : null}
      {cards.length === 0 ? <p className="text-body text-secondary">No card on file yet. Add one to book walks.</p> : null}
      <ul className="flex flex-col gap-sm">
        {cards.map((c) => (
          <li key={c.id}>
            <Card className="flex flex-wrap items-center gap-md">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-bold">{cardWords(c)}</span>
                <span className="text-small text-secondary">{expiry(c)}</span>
              </div>
              {c.isDefault ? <Badge tone="success">Default</Badge> : null}
              {!c.isDefault ? (
                <Button variant="secondary" loading={busy === c.id} onClick={() => run(c.id, makeDefaultCardAction, 'Default card changed.')}>
                  Make default
                </Button>
              ) : null}
              <Button variant="ghost" disabled={busy === c.id} onClick={() => run(c.id, removeCardAction, 'Card removed.')} aria-label={`Remove ${cardWords(c)}`}>
                Remove
              </Button>
            </Card>
          </li>
        ))}
      </ul>
      <div>
        <Button variant={cards.length ? 'secondary' : 'primary'} onClick={() => setAdding(true)}>
          Add a card
        </Button>
      </div>
      <AddCardDialog
        open={adding}
        onClose={() => setAdding(false)}
        publishableKey={publishableKey}
        askDefault={cards.length > 0}
        onSaved={() => {
          toast.show('Card saved.', 'success')
          router.refresh()
        }}
      />
    </div>
  )
}
