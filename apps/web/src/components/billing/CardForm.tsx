'use client'

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { loadStripe } from '@stripe/stripe-js'
import { Banner, Button, Checkbox, Skeleton, TextField } from '@opc/ui'
import type { CardSummary } from '@/lib/stripe'
import {
  authenticateTestCardAction,
  confirmTestCardAction,
  finishCardSetupAction,
  startCardSetupAction,
} from '@/app/app/billing/actions'

/**
 * P-05 card form. With a Stripe publishable key it is Stripe Elements, so card numbers never touch our
 * server. Without one (local and test runs) it is a plain form that takes Stripe test card numbers only.
 */
export function CardForm({ publishableKey, onSaved, askDefault = false }: { publishableKey: string | null; onSaved: (card: CardSummary) => void; askDefault?: boolean }) {
  return publishableKey ? <ElementsForm publishableKey={publishableKey} onSaved={onSaved} askDefault={askDefault} /> : <TestCardForm onSaved={onSaved} askDefault={askDefault} />
}

type Fields = { number: string; expMonth: string; expYear: string; cvc: string }

function TestCardForm({ onSaved, askDefault }: { onSaved: (card: CardSummary) => void; askDefault: boolean }) {
  const [f, setF] = useState<Fields>({ number: '', expMonth: '', expYear: '', cvc: '' })
  const [makeDefault, setMakeDefault] = useState(true)
  const [error, setError] = useState<{ message: string; field?: string } | null>(null)
  const [pending, setPending] = useState(false)
  const [auth, setAuth] = useState<string | null>(null)

  const set = (k: keyof Fields) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    setError(null)
    try {
      const si = await startCardSetupAction()
      if (!si.ok) return setError({ message: si.message })
      const r = await confirmTestCardAction({ setupIntentId: si.data.setupIntentId, ...f, makeDefault })
      if (!r.ok) return setError({ message: r.message, field: r.field })
      if (r.data.status === 'saved') onSaved(r.data.card)
      else if (r.data.status === 'needs_authentication') setAuth(r.data.setupIntentId)
      else setError({ message: r.data.message })
    } finally {
      setPending(false)
    }
  }

  async function authenticate(approve: boolean) {
    if (!auth) return
    setPending(true)
    try {
      const r = await authenticateTestCardAction({ setupIntentId: auth, approve, makeDefault })
      setAuth(null)
      if (!r.ok) return setError({ message: r.message })
      if (r.data.status === 'saved') onSaved(r.data.card)
      else setError({ message: r.data.status === 'failed' ? r.data.message : 'Your bank did not confirm the card. Try again.' })
    } finally {
      setPending(false)
    }
  }

  if (auth) {
    return (
      <div className="flex flex-col gap-md">
        <Banner tone="info" title="Your bank wants to confirm this card">
          This is the test version of the bank check. Choose what the bank does.
        </Banner>
        <div className="flex flex-wrap gap-sm">
          <Button onClick={() => authenticate(true)} loading={pending}>
            Approve the check
          </Button>
          <Button variant="secondary" onClick={() => authenticate(false)} disabled={pending}>
            Fail the check
          </Button>
        </div>
      </div>
    )
  }

  const err = (k: string) => (error?.field === k ? error.message : undefined)
  return (
    <form onSubmit={submit} className="flex flex-col gap-md" noValidate>
      <Banner tone="info" title="Test mode">
        Use a Stripe test card such as 4242 4242 4242 4242. Real cards are not accepted here.
      </Banner>
      {error && !error.field ? <Banner tone="error">{error.message}</Banner> : null}
      <TextField label="Card number" inputMode="numeric" autoComplete="cc-number" value={f.number} onChange={set('number')} error={err('number')} required />
      <div className="grid grid-cols-3 items-end gap-sm">
        <TextField label="Month" inputMode="numeric" autoComplete="cc-exp-month" placeholder="MM" value={f.expMonth} onChange={set('expMonth')} error={err('expMonth')} required />
        <TextField label="Year" inputMode="numeric" autoComplete="cc-exp-year" placeholder="YY" value={f.expYear} onChange={set('expYear')} error={err('expYear')} required />
        <TextField label="CVC" placeholder="123" inputMode="numeric" autoComplete="cc-csc" value={f.cvc} onChange={set('cvc')} error={err('cvc')} required />
      </div>
      {askDefault ? <Checkbox label="Use this card for future payments" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} /> : null}
      <Button type="submit" loading={pending} fullWidth>
        Save card
      </Button>
    </form>
  )
}

function ElementsForm({ publishableKey, onSaved, askDefault }: { publishableKey: string; onSaved: (card: CardSummary) => void; askDefault: boolean }) {
  const stripePromise = useMemo(() => loadStripe(publishableKey), [publishableKey])
  const [setup, setSetup] = useState<{ setupIntentId: string; clientSecret: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    startCardSetupAction().then((r) => {
      if (!live) return
      if (r.ok) setSetup(r.data)
      else setError(r.message)
    })
    return () => {
      live = false
    }
  }, [])
  if (error) return <Banner tone="error">{error}</Banner>
  if (!setup) return <Skeleton className="h-xl" />
  return (
    <Elements stripe={stripePromise} options={{ clientSecret: setup.clientSecret }}>
      <ElementsInner setupIntentId={setup.setupIntentId} onSaved={onSaved} askDefault={askDefault} />
    </Elements>
  )
}

function ElementsInner({ setupIntentId, onSaved, askDefault }: { setupIntentId: string; onSaved: (card: CardSummary) => void; askDefault: boolean }) {
  const stripe = useStripe()
  const elements = useElements()
  const [makeDefault, setMakeDefault] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!stripe || !elements) return
    setPending(true)
    setError(null)
    try {
      // Stripe shows its own 3D Secure step when the bank asks for one.
      const r = await stripe.confirmSetup({ elements, redirect: 'if_required', confirmParams: { return_url: `${window.location.origin}/app/billing` } })
      if (r.error) return setError(r.error.message ?? 'We could not save that card. Try another card.')
      const done = await finishCardSetupAction({ setupIntentId, makeDefault })
      if (!done.ok) return setError(done.message)
      if (done.data.status === 'saved') onSaved(done.data.card)
      else setError(done.data.status === 'failed' ? done.data.message : 'Your bank did not confirm the card. Try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-md">
      {error ? <Banner tone="error">{error}</Banner> : null}
      <PaymentElement />
      {askDefault ? <Checkbox label="Use this card for future payments" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} /> : null}
      <Button type="submit" loading={pending} disabled={!stripe} fullWidth>
        Save card
      </Button>
    </form>
  )
}
