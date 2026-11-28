import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { PageTitle, Section } from '@/components/site/Chrome'
import { MeetGreetForm } from '@/components/site/MeetGreetForm'
import { SERVICES } from '@/content/services'

export const metadata: Metadata = {
  title: 'Free meet and greet',
  description: 'Ask for a free meet and greet. We meet you and your dog before your first walk.',
  alternates: { canonical: '/meet' },
}

/** WP-1.4: meet-and-greet request. No account needed. Outside the area means a fee, never a no. */
export default async function MeetPage() {
  const cfg = await getConfig()
  const days = cfg.support.replyBusinessDays
  const maxDogs = Math.max(...SERVICES.map((s) => cfg.prices[s.key].maxDogs))
  return (
    <>
      <Section>
        <PageTitle
          title="Book a free meet and greet"
          lead="We meet you and your dog first, free. We learn your dog's routine and check how your walker will get in."
        />
      </Section>
      <Section label="Request form" className="pt-0">
        <div className="grid gap-lg md:grid-cols-3">
          <Card padding="lg" className="md:col-span-2">
            <MeetGreetForm maxDogs={maxDogs} />
          </Card>
          <div className="flex flex-col gap-md">
            <Card className="flex flex-col gap-xs">
              <h2 className="text-heading">What happens next</h2>
              <p className="text-body text-secondary">
                We email you within {days} business day{days === 1 ? '' : 's'} to pick a time. The visit is free.
              </p>
            </Card>
            <Card className="flex flex-col gap-xs">
              <h2 className="text-heading">Where we work</h2>
              <p className="text-body text-secondary">
                Oakwood and up to {cfg.surcharges.serviceAreaMiles} miles beyond. Farther out, we are still glad to come for {formatCents(cfg.surcharges.outOfAreaCents)} more per
                visit.
              </p>
            </Card>
          </div>
        </div>
      </Section>
    </>
  )
}
