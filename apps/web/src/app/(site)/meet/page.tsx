import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { PageTitle, Section } from '@/components/site/Chrome'
import { MeetGreetForm } from '@/components/site/MeetGreetForm'
import { SERVICES } from '@/content/services'

export const metadata: Metadata = {
  title: 'Book your free meet and greet',
  description: 'Meet your Oakwood dog walker at home before you book anything. Free, with no account or card needed.',
  alternates: { canonical: '/meet' },
}

/** WP-1.4: meet-and-greet request, the funnel's one conversion. No account needed. Outside the area means a fee, never a no. */
export default async function MeetPage() {
  const cfg = await getConfig()
  const days = cfg.support.replyBusinessDays
  const maxDogs = Math.max(...SERVICES.map((s) => cfg.prices[s.key].maxDogs))
  const next = [
    { title: 'We email you', body: `Within ${days} business day${days === 1 ? '' : 's'}, to pick a time that suits you.` },
    { title: 'We meet at your home', body: "We meet your dog, learn the routine, and test how your walker will get in." },
    { title: 'You decide', body: 'Book your first walk in the app if we are right for your dog. If not, you owe nothing.' },
  ]
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Free, at your home"
          title="Book your free meet and greet"
          lead="Before anyone walks your dog, we come and meet you both. It takes one short form, and there is nothing to pay."
        />
      </Section>
      <Section label="Request form" className="pt-0">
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
                Oakwood and up to {cfg.surcharges.serviceAreaMiles} miles beyond, at no extra fee. Farther out, we are still glad to come for{' '}
                {formatCents(cfg.surcharges.outOfAreaCents)} more per visit.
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
