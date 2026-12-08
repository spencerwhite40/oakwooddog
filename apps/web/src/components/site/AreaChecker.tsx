'use client'

import { useState, useTransition } from 'react'
import type { Config } from '@opc/config'
import { formatCents } from '@opc/core'
import { Button } from '@opc/ui'
import { AddressPicker } from '@/components/AddressPicker'
import { checkAddress, type AreaAnswer } from '@/server/areaCheck'

/** G-20: service-area checker. Inline in the hero (compact) and on /service-area. */
export function AreaChecker({ cfg, compact = false }: { cfg: Config; compact?: boolean }) {
  const [address, setAddress] = useState('')
  const [answer, setAnswer] = useState<AreaAnswer | null>(null)
  const [pending, start] = useTransition()

  return (
    <form
      className="flex flex-col gap-sm"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => setAnswer(await checkAddress(address)))
      }}
    >
      <div className={compact ? 'flex flex-col gap-sm sm:flex-row sm:items-end' : 'flex flex-col gap-sm'}>
        <AddressPicker
          label="Check your address"
          name="address"
          value={address}
          onChange={(v) => {
            setAddress(v)
            setAnswer(null)
          }}
          onPick={(a) => start(async () => setAnswer(await checkAddress(a.label)))}
          help={compact ? undefined : cfg.service.oakwoodOnly ? 'Start typing and pick your home from the list.' : `We serve Oakwood and up to ${cfg.surcharges.serviceAreaMiles} miles beyond.`}
          className="flex-1"
        />
        <Button type="submit" variant="secondary" loading={pending}>
          Check my address
        </Button>
      </div>
      <p aria-live="polite" className="text-body" data-testid="area-answer">
        {answer?.kind === 'inside' ? (answer.label ? `Good news: we serve ${answer.label}.` : "Good news: you're in our service area.") : null}
        {answer?.kind === 'notOakwood'
          ? "We serve homes in the City of Oakwood only for now, so we can give every client our full attention. If you're in Oakwood, start typing your street and pick your home from the list."
          : null}
        {answer?.kind === 'outside'
          ? `You're outside our usual area. We can still walk your dog for ${formatCents(answer.feeCents)} more per visit.`
          : null}
        {answer?.kind === 'unknown' ? answer.message : null}
      </p>
      {answer?.kind === 'inside' || answer?.kind === 'outside' ? (
        <a href="/meet" className="inline-flex min-h-tap items-center self-start text-button uppercase underline decoration-accent underline-offset-8" data-cta="area-check">
          Request your introduction
        </a>
      ) : null}
    </form>
  )
}
