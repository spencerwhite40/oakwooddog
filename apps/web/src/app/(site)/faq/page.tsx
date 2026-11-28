import type { Metadata } from 'next'
import { buttonClasses } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { PageTitle, Section } from '@/components/site/Chrome'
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
        <PageTitle title="Questions" lead="Answers about booking, prices, cancellations, walkers, safety and accounts." />
      </Section>
      <Section label="All questions" className="pt-0">
        <FaqSearch items={faqs(cfg)} groups={FAQ_GROUPS} initialQuery={q} />
      </Section>
      <Section tone="surface" label="Still have a question">
        <div className="flex flex-col items-start gap-md md:flex-row md:items-center md:justify-between">
          <p className="text-heading">Still have a question?</p>
          <a href="/contact" className={buttonClasses('primary')}>
            Contact us
          </a>
        </div>
      </Section>
    </>
  )
}
