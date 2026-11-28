import type { Metadata } from 'next'
import { getConfig } from '@/lib/config'
import { MeetCta, PageTitle, Section } from '@/components/site/Chrome'
import { FaqSearch } from '@/components/site/FaqSearch'
import { FAQ_GROUPS, faqs } from '@/content/faq'

export const metadata: Metadata = {
  title: 'Questions',
  description: 'Answers about booking, prices, cancellations, walkers, safety and accounts.',
  alternates: { canonical: '/faq' },
}

/** M-08. Grouped accordions with a search box; /faq?q=word filters on the server too. */
export default async function FaqPage({ searchParams }: { searchParams?: Promise<{ q?: string | string[] }> }) {
  const [cfg, sp] = await Promise.all([getConfig(), searchParams ?? Promise.resolve({} as { q?: string | string[] })])
  const q = typeof sp.q === 'string' ? sp.q.slice(0, 100) : ''
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Questions"
          title="Everything owners ask before booking"
          lead="Straight answers on booking, prices, cancellations, walkers, safety and accounts. Search, or browse by topic."
        />
      </Section>
      <Section label="All questions" className="pt-0">
        <FaqSearch items={faqs(cfg)} groups={FAQ_GROUPS} initialQuery={q} />
      </Section>
      <Section tone="surface" label="Still have a question">
        <div className="flex flex-col items-start gap-md md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-xs">
            <p className="text-heading">The best answer is a visit</p>
            <p className="text-body text-secondary">
              Ask us anything in person at your free meet and greet, or{' '}
              <a href="/contact" className="underline underline-offset-4">
                send us a message
              </a>
              .
            </p>
          </div>
          <MeetCta />
        </div>
      </Section>
    </>
  )
}
