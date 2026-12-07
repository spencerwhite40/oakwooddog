'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Checkbox, RadioGroup, TextField, useToast } from '@opc/ui'
import { endPromotion, savePromotion } from '@/server/adminPromotions'
import type { PromotionFormValues } from '@/server/adminPromotionForm'
import { DATETIME } from './styles'

type Option<T extends string> = { value: T; label: string }

/** D-19 create or edit a promotion. Dates are Oakwood local time; the end is the moment the code stops working. */
export function PromotionForm({
  initial,
  serviceOptions,
  tierOptions,
}: {
  initial: PromotionFormValues
  serviceOptions: Option<PromotionFormValues['services'][number]>[]
  tierOptions: Option<PromotionFormValues['tiers'][number]>[]
}) {
  const [v, setV] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const toast = useToast()
  const set = <K extends keyof PromotionFormValues>(k: K, value: PromotionFormValues[K]) => setV((s) => ({ ...s, [k]: value }))
  const toggle = <T extends string>(list: T[], item: T, on: boolean) => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item))

  return (
    <Card as="section" aria-labelledby="promo-form" className="flex flex-col gap-md">
      <h2 id="promo-form" className="text-heading">
        {initial.id ? `Edit ${initial.code}` : 'New promotion'}
      </h2>
      <form
        className="flex flex-col gap-md"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setMessage(null)
          start(async () => {
            const r = await savePromotion(v)
            if (r.ok) {
              setErrors({})
              toast.show(initial.id ? 'Promotion saved' : 'Promotion created', 'success')
              if (!initial.id) window.location.assign('/admin/promotions')
            } else {
              setErrors(r.fields ?? {})
              setMessage(r.message)
            }
          })
        }}
      >
        <div className="grid grid-cols-1 gap-md md:grid-cols-2">
          <TextField id="promo-code" label="Code" required help="Letters and numbers. Saved in capitals." value={v.code} onChange={(e) => set('code', e.target.value)} error={errors.code} />
          <TextField id="promo-name" label="Name" required help="For admin only." value={v.name} onChange={(e) => set('name', e.target.value)} error={errors.name} />
        </div>
        <RadioGroup
          legend="Discount"
          name="promo-kind"
          value={v.kind}
          onChange={(k) => set('kind', k as PromotionFormValues['kind'])}
          options={[
            { value: 'percent', label: 'Percent off the visit price' },
            { value: 'amount_cents', label: 'Dollar amount off the visit price' },
          ]}
        />
        <TextField
          id="promo-value"
          label={v.kind === 'percent' ? 'Percent off' : 'Dollars off'}
          inputMode="decimal"
          required
          value={v.value}
          onChange={(e) => set('value', e.target.value)}
          error={errors.value}
          help="Surcharges are never discounted."
        />
        <fieldset className="flex flex-col gap-xs">
          <legend className="text-body font-bold text-primary">Services</legend>
          <p className="text-small text-secondary">Leave all unticked to cover every service.</p>
          {serviceOptions.map((o) => (
            <Checkbox key={o.value} id={`promo-svc-${o.value}`} label={o.label} checked={v.services.includes(o.value)} onChange={(e) => set('services', toggle(v.services, o.value, e.target.checked))} />
          ))}
          {errors.services ? <p className="text-small text-danger">{errors.services}</p> : null}
        </fieldset>
        <fieldset className="flex flex-col gap-xs">
          <legend className="text-body font-bold text-primary">Booking type</legend>
          <p className="text-small text-secondary">Leave both unticked to cover one-off visits and plans.</p>
          {tierOptions.map((o) => (
            <Checkbox key={o.value} id={`promo-tier-${o.value}`} label={o.label} checked={v.tiers.includes(o.value)} onChange={(e) => set('tiers', toggle(v.tiers, o.value, e.target.checked))} />
          ))}
        </fieldset>
        <div className="grid grid-cols-1 gap-md md:grid-cols-2">
          <label className="flex flex-col gap-xs" htmlFor="promo-start">
            <span className="text-body font-bold text-primary">Starts (Oakwood time)</span>
            <input
              id="promo-start"
              type="datetime-local"
              className={DATETIME}
              value={v.startsAt}
              onChange={(e) => set('startsAt', e.target.value)}
              aria-invalid={errors.startsAt ? true : undefined}
              aria-describedby={errors.startsAt ? 'promo-start-error' : 'promo-start-help'}
            />
            <span id="promo-start-help" className="text-small text-secondary">
              Blank starts now.
            </span>
            {errors.startsAt ? (
              <span id="promo-start-error" className="text-small text-danger">
                {errors.startsAt}
              </span>
            ) : null}
          </label>
          <label className="flex flex-col gap-xs" htmlFor="promo-end">
            <span className="text-body font-bold text-primary">Ends (Oakwood time)</span>
            <input
              id="promo-end"
              type="datetime-local"
              className={DATETIME}
              value={v.endsAt}
              onChange={(e) => set('endsAt', e.target.value)}
              aria-invalid={errors.endsAt ? true : undefined}
              aria-describedby={errors.endsAt ? 'promo-end-error' : 'promo-end-help'}
            />
            <span id="promo-end-help" className="text-small text-secondary">
              The code stops working at this moment. Blank runs until ended.
            </span>
            {errors.endsAt ? (
              <span id="promo-end-error" className="text-small text-danger">
                {errors.endsAt}
              </span>
            ) : null}
          </label>
        </div>
        <TextField id="promo-cap" label="Redemption cap" inputMode="numeric" help="Blank for no cap." value={v.maxRedemptions} onChange={(e) => set('maxRedemptions', e.target.value)} error={errors.maxRedemptions} />
        <Checkbox id="promo-new" label="New customers only" help="Only households with no paid order yet." checked={v.newCustomersOnly} onChange={(e) => set('newCustomersOnly', e.target.checked)} />
        {message ? (
          <p role="alert" className="text-small text-danger">
            {message}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-sm">
          <Button type="submit" loading={pending}>
            {initial.id ? 'Save promotion' : 'Create promotion'}
          </Button>
          <a href="/admin/promotions" className="inline-flex min-h-tap items-center px-sm text-button underline underline-offset-4">
            Cancel
          </a>
        </div>
      </form>
    </Card>
  )
}

/** Ends a promotion now: it stops applying to quotes at once. */
export function EndPromotionButton({ id, code }: { id: string; code: string }) {
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Button
      variant="ghost"
      disabled={pending}
      onClick={() => {
        if (!window.confirm(`End ${code} now? It stops working on new quotes at once.`)) return
        start(async () => {
          const r = await endPromotion(id)
          toast.show(r.ok ? `${code} ended` : r.message, r.ok ? 'success' : 'error')
        })
      }}
    >
      End {code}
    </Button>
  )
}
