import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card, Monogram } from '@opc/ui'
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

/** M-06. A short panel on where we walk beside the address check; no third-party map script loads here. */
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

      <Section label="Where we walk" className="pt-0 md:pt-0">
        <div className="grid gap-lg md:grid-cols-2">
          <div className="flex flex-col justify-center gap-lg rounded-card bg-inverse p-lg text-inverse md:p-xl">
            <Monogram size="lg" />
            <div className="flex flex-col gap-xs">
              <p className="text-label text-accent">{area.oakwoodOnly ? 'Our neighborhood' : 'Our area'}</p>
              <h2 className="font-serif text-title font-normal">{area.oakwoodOnly ? 'The City of Oakwood, Ohio' : `Oakwood and ${miles} miles around it`}</h2>
            </div>
            <ul className="flex flex-col gap-sm text-body">
              {(area.oakwoodOnly
                ? [`${homes} homes, and no others`, 'Every client a few minutes from the last', 'Never squeezed between cross-town jobs']
                : [`No extra fee within ${miles} miles of Oakwood`, `${fee} more per visit farther out`, 'Every visit unhurried']
              ).map((t) => (
                <li key={t} className="flex items-start gap-sm border-t border-accent pt-sm">
                  {t}
                </li>
              ))}
            </ul>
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
                {fee} more per visit, and we are still glad to come. Send the introduction form and we will confirm your address.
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
