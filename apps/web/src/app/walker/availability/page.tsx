import { formatCents } from '@opc/core'
import { Banner } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadAvailability } from '@/lib/walkerAvailability'
import { AvailabilityForm } from '@/components/walker/AvailabilityForm'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Availability and auto-book' }

/** W-08 availability, limits and auto-book with a minimum pay. */
export default async function AvailabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>
}) {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const a = await loadAvailability(s.userId, cfg)
  // The business owner walking their own clients: no auto-book rules or pay band to set.
  const owner = s.role === 'admin'
  const justSetUp = (await searchParams).setup === '1'
  return (
    <>
      {owner ? (
        <>
          <PageHead title="Your hours" lead="When clients can book you, and the dogs you take." />
          {justSetUp ? (
            <Banner tone="success" title="Booking is open">
              You are set up as the walker, with 6:00 AM to 10:00 PM every day to start. Change the
              hours below to the ones you really work, then save. Your starting point for drive
              times is on the Route tab.
            </Banner>
          ) : null}
        </>
      ) : (
        <PageHead
          title="Availability and auto-book"
          lead="When you can walk, what you will take, and the walks we may claim for you."
        />
      )}
      <AvailabilityForm
        owner={owner}
        d={{
          windows: a.windows,
          maxDogs: a.maxDogs,
          maxSizeClass: a.maxSizeClass,
          paused: a.paused,
          autoBook: {
            enabled: a.autoBook.enabled,
            serviceCodes: a.autoBook.serviceCodes,
            minRateDollars: (a.autoBook.minRateCentsPerHr / 100).toFixed(2).replace(/\.00$/, ''),
            maxDistanceMiles: a.autoBook.maxDistanceMiles,
            maxDogs: a.autoBook.maxDogs,
            maxSizeClass: a.autoBook.maxSizeClass,
            onlyWithinAvailability: a.autoBook.onlyWithinAvailability,
            earliestHoursAhead: a.autoBook.earliestHoursAhead,
            maxShiftsPerDay: a.autoBook.maxShiftsPerDay,
          },
          bandMin: formatCents(cfg.pay.bandMinCentsPerHr),
          bandMax: formatCents(cfg.pay.bandMaxCentsPerHr),
        }}
      />
    </>
  )
}
