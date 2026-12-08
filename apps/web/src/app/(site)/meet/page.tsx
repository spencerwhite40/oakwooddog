import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { PageTitle, Section } from '@/components/site/Chrome'
import { MeetGreetForm } from '@/components/site/MeetGreetForm'
import { SERVICES } from '@/content/services'
import { areaCopy } from '@/content/area'

export const metadata: Metadata = {
  title: 'Request your introduction',
  description: 'A complimentary introduction at your home in Oakwood, before you book anything. No account or card needed.',
  alternates: { canonical: '/meet' },
}

/** WP-1.4: meet-and-greet request, the funnel's one conversion. No account needed. Outside the area means a fee, never a no. */
export default async function MeetPage() {
  const cfg = await getConfig()
  const days = cfg.support.replyBusinessDays
  const maxDogs = Math.max(...SERVICES.map((s) => cfg.prices[s.key].maxDogs))
  const next = [
    { title: 'We email you', body: `Within ${days} business day${days === 1 ? '' : 's'}, to pick a time that suits you.` },
    { title: 'We visit', body: 'We meet your dog, learn the routine, walk the route together and check how we will get in.' },
    { title: 'You decide', body: 'Book only if we are right for your dog. If not, you owe nothing at all.' },
  ]
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Complimentary, at your home"
          title="Request your introduction"
          lead="Before we ever walk your dog, we come to meet you both at home. One short form, and nothing to pay."
        />
      </Section>
      <Section label="Request form" className="pt-0 md:pt-0">
        <div className="grid gap-lg md:grid-cols-3">
          <Card padding="lg" className="md:col-span-2">
            <MeetGreetForm maxDogs={maxDogs} />
          </Card>
          <div className="flex flex-col gap-md">
            <Card className="flex flex-col gap-md">
              <h2 className="text-heading">What happens next</h2>
              <ol className="flex flex-col gap-md">
                {next.map((n, i) => (
                  <li key={n.title} className="flex gap-sm">
                    <span aria-hidden="true" className="font-serif text-heading text-primary">
                      {i + 1}.
                    </span>
                    <span className="flex flex-col gap-xs">
                      <span className="text-body font-bold">{n.title}</span>
                      <span className="text-small text-secondary">{n.body}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
            <Card className="flex flex-col gap-xs">
              <h2 className="text-heading">Where we work</h2>
              <p className="text-body text-secondary">
                {areaCopy(cfg).sentence}
              </p>
            </Card>
            <Card className="flex flex-col gap-xs">
              <h2 className="text-heading">Already met us?</h2>
              <p className="text-body text-secondary">
                <a href="/signup" className="underline underline-offset-4">
                  Create your account
                </a>{' '}
                to set up your dog and book walks.
              </p>
            </Card>
          </div>
        </div>
      </Section>
    </>
  )
}
