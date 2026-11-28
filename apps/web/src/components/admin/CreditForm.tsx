'use client'

import { useState, useTransition } from 'react'
import { formatCents } from '@opc/core'
import { Button, Card, RadioGroup, Select, TextArea, TextField, useToast } from '@opc/ui'
import { grantCredit } from '@/server/adminCredit'
import { ADMIN_CREDIT_REASONS, CREDIT_REASON_LABEL } from '@/server/adminCreditReasons'
import { dollarsToCents } from '@/server/adminTypes'

type Household = { id: string; label: string; balanceCents: number }

/**
 * P-20 grant or adjust credit with a reason. Above the confirm threshold the admin types the amount again; the
 * server checks the same rule, so this field only saves a round trip.
 */
export function CreditForm({ households, initialHousehold, confirmAboveCents }: { households: Household[]; initialHousehold: string; confirmAboveCents: number }) {
  const [householdId, setHouseholdId] = useState(initialHousehold)
  const [direction, setDirection] = useState<'add' | 'remove'>('add')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState<string>('goodwill')
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const toast = useToast()
  const cents = dollarsToCents(amount)
  const needsConfirm = cents != null && cents > confirmAboveCents
  const current = households.find((h) => h.id === householdId)

  return (
    <Card as="section" aria-labelledby="credit-form" className="flex flex-col gap-md">
      <h2 id="credit-form" className="text-heading">
        Grant or adjust credit
      </h2>
      <form
        className="flex flex-col gap-md"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setMessage(null)
          start(async () => {
            const r = await grantCredit({ householdId, direction, amount, reason: reason as (typeof ADMIN_CREDIT_REASONS)[number], note, confirm: needsConfirm ? confirm : undefined })
            if (r.ok) {
              setErrors({})
              setAmount('')
              setNote('')
              setConfirm('')
              toast.show(`Done. The balance is now ${formatCents(r.data?.balanceCents ?? 0)}.`, 'success')
            } else {
              setErrors(r.fields ?? {})
              setMessage(r.message)
            }
          })
        }}
      >
        <Select
          id="credit-household"
          label="Customer"
          placeholder="Pick a customer"
          value={householdId}
          onChange={(e) => setHouseholdId(e.target.value)}
          options={households.map((h) => ({ value: h.id, label: `${h.label} (${formatCents(h.balanceCents)})` }))}
          error={errors.householdId}
          help={current ? `Current balance ${formatCents(current.balanceCents)}.` : undefined}
        />
        <RadioGroup
          legend="Change"
          name="credit-direction"
          value={direction}
          onChange={(d) => {
            setDirection(d as 'add' | 'remove')
            if (d === 'remove') setReason('admin_adjust')
          }}
          options={[
            { value: 'add', label: 'Add credit', help: 'The owner gets an email and an in-app notice.' },
            { value: 'remove', label: 'Lower the balance', help: 'An adjustment. The balance never goes below zero.' },
          ]}
        />
        <TextField id="credit-amount" label="Amount ($)" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} />
        <Select
          id="credit-reason"
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          options={ADMIN_CREDIT_REASONS.map((r) => ({ value: r, label: CREDIT_REASON_LABEL[r] ?? r, disabled: direction === 'remove' && r !== 'admin_adjust' }))}
          error={errors.reason}
        />
        <TextArea id="credit-note" label="Why" required help="Saved on the ledger and in the audit log." rows={3} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
        {needsConfirm || errors.confirm ? (
          <TextField
            id="credit-confirm"
            label={`Type ${cents != null ? (cents / 100).toFixed(2) : 'the amount'} to confirm`}
            help={`Changes over ${formatCents(confirmAboveCents)} need the amount typed again.`}
            required
            autoComplete="off"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={errors.confirm}
          />
        ) : null}
        {message ? (
          <p role="alert" className="text-small text-danger">
            {message}
          </p>
        ) : null}
        <div>
          <Button type="submit" loading={pending}>
            {direction === 'add' ? 'Add credit' : 'Lower balance'}
          </Button>
        </div>
      </form>
    </Card>
  )
}
