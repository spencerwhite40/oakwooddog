import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { AreaChecker } from '@/components/site/AreaChecker'

export const metadata: Metadata = {
  title: 'Service area',
  description: 'We walk dogs in Oakwood, Ohio and just beyond. Check your address.',
  alternates: { canonical: '/service-area' },
}

/** M-06. The map is a plain card until a map is added; no third-party map script loads here. */
export default async function ServiceAreaPage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const miles = cfg.surcharges.serviceAreaMiles
  const fee = formatCents(cfg.surcharges.outOfAreaCents)
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Service area"
          title="Is your street on our route?"
          lead={`We walk dogs in Oakwood, Ohio and up to ${miles} miles beyond at no extra fee. Type your address for an instant answer.`}
        />
      </Section>

      <Section label="Map and address check" className="pt-0">
        <div className="grid gap-lg md:grid-cols-2">
          <div
            role="img"
            aria-label={`Map of Oakwood and the ${miles}-mile ring around it (placeholder until the map is added)`}
            className="flex aspect-photo w-full flex-col items-center justify-center gap-sm rounded-card border border-default bg-accent-tint p-md text-center text-primary"
          >
            <span aria-hidden="true" className="font-serif text-title">
              Oakwood
            </span>
            <span aria-hidden="true" className="text-body">
              and {miles} miles around it
            </span>
          </div>
          <div className="flex flex-col gap-lg">
            <Card className="flex flex-col gap-md">
              <h2 className="text-heading">Check my address</h2>
              <AreaChecker cfg={cfg} />
            </Card>
          </div>
        </div>
      </Section>

      <Section tone="surface" label="Fees by distance">
        <SectionTitle>What it costs by distance</SectionTitle>
        <ul className="grid gap-md md:grid-cols-2">
          <li>
            <Card className="flex h-full flex-col gap-xs">
              <h3 className="text-heading">Oakwood and up to {miles} miles beyond</h3>
              <p className="text-body text-secondary">No extra fee.</p>
            </Card>
          </li>
          <li>
            <Card className="flex h-full flex-col gap-xs">
              <h3 className="text-heading">Farther out</h3>
              <p className="text-body text-secondary">
                {fee} more per visit, and we are still glad to come. Send the meet and greet form and we will confirm your address.
              </p>
            </Card>
          </li>
        </ul>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
