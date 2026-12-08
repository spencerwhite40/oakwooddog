import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { AreaChecker } from '@/components/site/AreaChecker'
import { areaCopy } from '@/content/area'
import { oakwoodAddressCount } from '@/lib/oakwoodAddresses'

export const metadata: Metadata = {
  title: 'Service area',
  description: 'We care for dogs in the City of Oakwood, Ohio. Check your address.',
  alternates: { canonical: '/service-area' },
}

/** M-06. The map is a plain card until a map is added; no third-party map script loads here. */
export default async function ServiceAreaPage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const miles = cfg.surcharges.serviceAreaMiles
  const fee = formatCents(cfg.surcharges.outOfAreaCents)
  const area = areaCopy(cfg)
  const homes = oakwoodAddressCount().toLocaleString('en-US')
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Where we walk"
          title="Service area"
          lead={area.oakwoodOnly ? `We serve only the City of Oakwood, Ohio: ${homes} homes, every one of them a few minutes away, so no visit is ever rushed.` : `Oakwood, Ohio and up to ${miles} miles beyond, at no extra fee.`}
        />
      </Section>

      <Section label="Map and address check" className="pt-0 md:pt-0">
        <div className="grid gap-lg md:grid-cols-2">
          <div
            role="img"
            aria-label={area.oakwoodOnly ? 'The City of Oakwood, Ohio' : `Map of Oakwood and the ${miles}-mile ring around it (placeholder until the map is added)`}
            className="flex aspect-photo w-full flex-col items-center justify-center gap-sm rounded-card border border-default bg-accent-tint p-md text-center text-primary"
          >
            <span aria-hidden="true" className="font-serif text-title">
              Oakwood
            </span>
            <span aria-hidden="true" className="text-body">
              {area.oakwoodOnly ? 'Ohio' : `and ${miles} miles around it`}
            </span>
          </div>
          <div className="flex flex-col gap-lg">
            <Card className="flex flex-col gap-md">
              <h2 className="text-heading">Is your home in Oakwood?</h2>
              <AreaChecker cfg={cfg} />
            </Card>
          </div>
        </div>
      </Section>

      {area.oakwoodOnly ? null : (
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
      )}

      <ClosingBand session={session} />
    </>
  )
}
