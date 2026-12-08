'use client'

import { useActionState } from 'react'
import { Banner, Button, buttonClasses } from '@opc/ui'
import { claimShiftAction } from '@/server/walkerActions'
import type { ClaimState } from '@/lib/walkerForms'

const empty: ClaimState = {}

/**
 * P-12 claim and P-30 lost race. One tap claims through claim_shift; the server decides the one winner.
 * On a loss the card shows the next best open walks instead of a dead end.
 */
export function ClaimButton({ shiftId, pay, owner = false }: { shiftId: string; pay: string; owner?: boolean }) {
  const [state, action, pending] = useActionState(claimShiftAction, empty)
  if (state.ok)
    return (
      <div className="flex w-full flex-col gap-sm" aria-live="polite">
        <Banner tone="success" title={owner ? 'It is yours' : 'Claimed'}>
          {state.message}
        </Banner>
        <a href={`/walker/shifts/${shiftId}`} className={buttonClasses('primary', 'lg')}>
          See the walk details
        </a>
      </div>
    )
  return (
    <form action={action} className="flex w-full flex-col gap-sm sm:w-auto">
      <input type="hidden" name="shiftId" value={shiftId} />
      {state.message ? (
        <div aria-live="polite" className="flex flex-col gap-sm">
          <Banner tone={state.code === 'ALREADY_CLAIMED' ? 'info' : 'error'}>{state.message}</Banner>
          {state.nextBest?.length ? (
            <ul className="flex flex-col gap-xs">
              {state.nextBest.map((n) => (
                <li key={n.id}>
                  <a href={`/walker/shifts/${n.id}`} className="flex min-h-tap items-center justify-between gap-sm rounded-control border border-default px-sm hover:bg-accent-tint">
                    <span className="flex flex-col">
                      <span className="text-body font-bold">{n.service}</span>
                      <span className="text-small text-secondary">
                        {n.when}, {n.area}
                      </span>
                    </span>
                    {owner ? null : <span className="text-body tabular-nums">{n.pay}</span>}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {state.code === 'ALREADY_CLAIMED' ? null : (
        <Button type="submit" size="lg" loading={pending} loadingLabel={owner ? 'Taking it' : 'Claiming'}>
          {owner ? 'Take this walk' : `Claim for ${pay}`}
        </Button>
      )}
    </form>
  )
}
