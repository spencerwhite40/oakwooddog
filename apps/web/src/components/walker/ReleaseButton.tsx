'use client'

import { useActionState, useState } from 'react'
import { Banner, Button, Modal, RadioGroup } from '@opc/ui'
import { releaseShiftAction } from '@/server/walkerActions'
import type { ReleaseState } from '@/lib/walkerForms'

const empty: ReleaseState = {}

export type ReleaseQuoteView = {
  penalized: boolean
  deduction: string
  waiverHours: number
  weatherHold: boolean
  freeHours: number
  until: string
}

/**
 * P-13 release. Under the free-release window the dialog names the deduction and the strike before the
 * walker confirms, and says both come off if another walker claims in time.
 */
export function ReleaseButton({ shiftId, quote, reasons }: { shiftId: string; quote: ReleaseQuoteView; reasons: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false)
  const [state, action, pending] = useActionState(releaseShiftAction, empty)
  if (state.ok)
    return (
      <Banner tone={state.penalized ? 'warning' : 'success'} title="Released">
        {state.message}
      </Banner>
    )
  return (
    <>
      <Button type="button" variant="secondary" size="lg" onClick={() => setOpen(true)}>
        Release this walk
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Release this walk?"
        description={`It starts ${quote.until}.`}
        dismissible={false}
      >
        <form action={action} className="flex flex-col gap-md" noValidate>
          <input type="hidden" name="shiftId" value={shiftId} />
          {quote.weatherHold ? (
            <Banner tone="info">A weather hold covers this walk, so releasing it is free.</Banner>
          ) : quote.penalized ? (
            <Banner tone="warning" title={`This costs ${quote.deduction} and 1 strike`}>
              It is less than {quote.freeHours} hours away. If another walker claims it at least {quote.waiverHours} hours before the start, we take both off.
            </Banner>
          ) : (
            <Banner tone="success">It is more than {quote.freeHours} hours away, so there is no charge and no strike.</Banner>
          )}
          {state.message ? <Banner tone="error">{state.message}</Banner> : null}
          <RadioGroup legend="Why are you releasing it?" name="reason" options={reasons} required error={state.errors?.reason} />
          <div className="flex flex-wrap justify-end gap-sm">
            <Button type="button" variant="ghost" size="lg" onClick={() => setOpen(false)}>
              Keep the walk
            </Button>
            <Button type="submit" variant={quote.penalized && !quote.weatherHold ? 'danger' : 'primary'} size="lg" loading={pending}>
              {quote.penalized && !quote.weatherHold ? `Release and accept ${quote.deduction}` : 'Release'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  )
}
