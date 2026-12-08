'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Banner, Button, Card, TextField, useToast } from '@opc/ui'
import { confirmHouseholdLocation } from '@/server/adminHouseholdLocation'

/**
 * Where the client lives, as the map placed it. Booking stays closed until a home is placed, so when the map
 * could not find the address this is where the office opens it: try the lookup again, or paste the point
 * from a map app (long-press the house; it shows two numbers like 39.7181, -84.1766).
 */
export function HouseholdLocation({
  householdId,
  address,
  located,
  inServiceArea,
  distanceMiles,
}: {
  householdId: string
  address: string
  located: boolean
  inServiceArea: boolean
  distanceMiles: number | null
}) {
  const [point, setPoint] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const toast = useToast()
  const router = useRouter()

  const run = (input: Parameters<typeof confirmHouseholdLocation>[0]) =>
    start(async () => {
      const r = await confirmHouseholdLocation(input)
      if (!r.ok) return setError(r.message)
      setError(null)
      setPoint('')
      toast.show(
        r.data?.inServiceArea
          ? 'Location confirmed. Booking is open for this client.'
          : 'Location confirmed, outside the service area: the out-of-area fee applies.',
        'success',
      )
      router.refresh()
    })

  return (
    <Card as="section" aria-labelledby="loc-heading" className="flex flex-col gap-md">
      <h2 id="loc-heading" className="text-heading">
        Home location
      </h2>
      <p className="text-small text-secondary">{address}</p>
      {located ? (
        <p className="text-body">
          {inServiceArea ? 'Inside the service area' : 'Outside the service area (out-of-area fee)'}
          {distanceMiles != null ? `, ${distanceMiles} miles from the center of Oakwood.` : '.'}
        </p>
      ) : (
        <Banner tone="warning" title="Not on the map yet">
          This client cannot book until their home is placed. Try the map again, or set the point by
          hand.
        </Banner>
      )}
      <div className="flex flex-col gap-sm">
        <Button
          variant="secondary"
          loading={pending}
          onClick={() => run({ householdId, mode: 'retry' })}
        >
          Look up the address again
        </Button>
        <details className="rounded-control border border-default p-sm" open={!located}>
          <summary className="min-h-tap cursor-pointer py-xs text-body font-semibold">
            {located ? 'Move the point by hand' : 'Set the point by hand'}
          </summary>
          <form
            className="flex flex-col gap-sm pt-sm md:flex-row md:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(point)
              if (!m)
                return setError(
                  'Paste the two numbers from a map app, for example 39.7181, -84.1766.',
                )
              run({ householdId, mode: 'manual', lat: Number(m[1]), lng: Number(m[2]) })
            }}
          >
            <TextField
              id="loc-point"
              label="Map point"
              help="From a map app: long-press the house and copy the two numbers."
              inputMode="decimal"
              autoComplete="off"
              placeholder="39.7181, -84.1766"
              value={point}
              onChange={(e) => setPoint(e.target.value)}
              error={error ?? undefined}
            />
            <div>
              <Button type="submit" variant="primary" loading={pending}>
                Save location
              </Button>
            </div>
          </form>
        </details>
      </div>
    </Card>
  )
}
