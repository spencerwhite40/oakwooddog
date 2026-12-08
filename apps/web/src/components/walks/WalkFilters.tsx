'use client'

import { useRouter } from 'next/navigation'
import { Select } from '@opc/ui'
import { monthLabel } from './words'

/** O-06 filters (dog, service, status, month). Each change reloads the list with the choice in the address. */
export function WalkFilters({
  tab,
  dogs,
  months,
  value,
}: {
  tab: 'upcoming' | 'past'
  dogs: { id: string; name: string }[]
  months: string[]
  value: { dog?: string; service?: string; status?: string; month?: string }
}) {
  const router = useRouter()
  const go = (k: string, v: string) => {
    const q = new URLSearchParams({ tab })
    for (const [key, val] of Object.entries({ ...value, [k]: v })) if (val) q.set(key, val)
    router.push(`/app/walks?${q.toString()}`)
  }
  const statuses =
    tab === 'upcoming'
      ? [
          { value: 'open', label: 'Finding a walker' },
          { value: 'claimed', label: 'Walker confirmed' },
          { value: 'active', label: 'Under way' },
        ]
      : [
          { value: 'complete', label: 'Done' },
          { value: 'cancelled', label: 'Cancelled' },
          { value: 'no_show', label: 'Missed' },
        ]
  return (
    <form className="grid grid-cols-2 gap-sm md:grid-cols-4" aria-label="Filter walks" onSubmit={(e) => e.preventDefault()}>
      <Select label="Dog" placeholder="All dogs" options={dogs.map((d) => ({ value: d.id, label: d.name }))} value={value.dog ?? ''} onChange={(e) => go('dog', e.target.value)} />
      <Select
        label="Service"
        placeholder="All services"
        options={[
          { value: 'walk30', label: '30-minute walk' },
          { value: 'walk60', label: '60-minute walk' },
          { value: 'checkin15', label: '15-minute check-in' },
        ]}
        value={value.service ?? ''}
        onChange={(e) => go('service', e.target.value)}
      />
      <Select label="Status" placeholder="Any status" options={statuses} value={value.status ?? ''} onChange={(e) => go('status', e.target.value)} />
      <Select label="Month" placeholder="Any month" options={months.map((m) => ({ value: m, label: monthLabel(m) }))} value={value.month ?? ''} onChange={(e) => go('month', e.target.value)} />
    </form>
  )
}
