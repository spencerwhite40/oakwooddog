'use client'

import { useState } from 'react'
import type { Config, ServiceCode } from '@opc/config'
import { formatCents } from '@opc/core'
import { Card, PriceLine, Receipt, Select } from '@opc/ui'
import { weeklyQuote } from '@/lib/quote'
import { SERVICES } from '@/content/services'

/** G-19: weekly cost calculator. Uses the same quoteVisit as checkout (WP-1.3). */
export function QuoteWidget({ cfg }: { cfg: Config }) {
  const [service, setService] = useState<ServiceCode>('walk30')
  const [visits, setVisits] = useState(3)
  const [dogs, setDogs] = useState(1)
  const q = weeklyQuote({ service, visitsPerWeek: visits, dogs }, cfg)
  const maxDogs = cfg.prices[service].maxDogs

  return (
    <Card className="grid gap-lg md:grid-cols-2" aria-label="Weekly cost calculator">
      <div className="flex flex-col gap-md">
        <Select
          label="Service"
          name="service"
          value={service}
          onChange={(e) => setService(e.target.value as ServiceCode)}
          options={SERVICES.map((s) => ({ value: s.key, label: s.name }))}
        />
        <Select
          label="Visits a week"
          name="visits"
          value={String(visits)}
          onChange={(e) => setVisits(Number(e.target.value))}
          options={[1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: String(n) }))}
        />
        <Select
          label="Dogs"
          name="dogs"
          value={String(Math.min(dogs, maxDogs))}
          onChange={(e) => setDogs(Number(e.target.value))}
          options={Array.from({ length: maxDogs }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
        />
      </div>
      <div aria-live="polite" className="flex flex-col gap-sm">
        {'error' in q ? (
          <p className="text-body text-danger">{q.error}</p>
        ) : (
          <>
            <Receipt label="Weekly cost">
              <PriceLine label={`One-time visits, ${visits} a week`} cents={q.oneOffWeekCents} />
              {q.planWeekCents != null ? (
                <PriceLine label={`Recurring plan, ${visits} a week`} cents={q.planWeekCents} variant="total" />
              ) : null}
            </Receipt>
            <p className="text-body" data-testid="quote-summary">
              {q.planWeekCents != null
                ? `A plan saves ${formatCents(q.savingCents)} a week (${formatCents(q.planVisit!.customerPriceCents)} a visit instead of ${formatCents(q.oneOffVisit.customerPriceCents)}).`
                : `Plans start at ${cfg.recurring.minVisitsPerWeek} visits a week. One visit is ${formatCents(q.oneOffVisit.customerPriceCents)}.`}
            </p>
            <p className="text-small text-secondary">
              {cfg.service.oakwoodOnly ? 'Before same-day or holiday fees.' : 'Before same-day, holiday or out-of-area fees.'} Plans have a {cfg.recurring.minWeeks}-week minimum.
            </p>
          </>
        )}
      </div>
    </Card>
  )
}
