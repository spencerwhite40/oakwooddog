'use client'

import { useState, useTransition } from 'react'
import type { Config } from '@opc/config'
import { formatCents } from '@opc/core'
import { Button, TextField } from '@opc/ui'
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
        <TextField
          label="Check your address"
          name="address"
          autoComplete="street-address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          help={compact ? undefined : `We serve Oakwood and up to ${cfg.surcharges.serviceAreaMiles} miles beyond.`}
          className="flex-1"
        />
        <Button type="submit" variant="secondary" loading={pending}>
          Check my address
        </Button>
      </div>
      <p aria-live="polite" className="text-body" data-testid="area-answer">
        {answer?.kind === 'inside' ? "Good news: you're in our service area." : null}
        {answer?.kind === 'outside'
          ? `You're outside our usual area. We can still walk your dog for ${formatCents(answer.feeCents)} more per visit.`
          : null}
        {answer?.kind === 'unknown' ? answer.message : null}
      </p>
    </form>
  )
}
