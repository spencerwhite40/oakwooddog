import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { buttonClasses } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { BrassRule, ClosingBand, Eyebrow, Section, SectionTitle } from '@/components/site/Chrome'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { AreaChecker } from '@/components/site/AreaChecker'
import { QuoteWidget } from '@/components/site/QuoteWidget'
import { faqs, LANDING_FAQ_IDS } from '@/content/faq'
import { SERVICES } from '@/content/services'

export const metadata: Metadata = {
  title: { absolute: 'Oakwood Pet Care: Oakwood residents caring for Oakwood dogs' },
  alternates: { canonical: '/' },
}

const NUMERALS = ['I', 'II', 'III']

const STEPS = [
  {
    title: 'Meet and greet.',
    body: "We meet you and your dog first, free. We learn your dog's routine and check how your walker will get in.",
  },
  {
    title: 'Set up your plan.',
    body: 'Tell us about your dog, add a card, and choose one-time walks or a recurring schedule.',
  },
  {
    title: 'Walk and watch.',
    body: 'Your walker is an Oakwood neighbor. You get a notice when they arrive, a photo at the halfway point, and the route and notes afterward.',
  },
]

const GETS = [
  { title: 'Live walk map', body: 'Follow the route while the walk is happening.' },
  { title: 'Photo updates', body: 'A photo at the halfway point and at drop-off.' },
  { title: 'Walk history', body: 'Every walk with its route, notes and photos.' },
  { title: 'In-app chat', body: 'Message your walker about the walk.' },
]

export default async function Home() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const items = faqs(cfg)
  const landingFaq = LANDING_FAQ_IDS.map((id) => items.find((f) => f.id === id)!).filter(Boolean)
  const site = process.env.SITE_URL ?? 'http://localhost:3000'
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: 'Oakwood Pet Care',
    url: site,
    areaServed: 'Oakwood, Ohio',
    description: 'Neighborhood dog walks with live updates, photos, and a route you can follow.',
  }
  const promises = [
    'Walkers who live in Oakwood',
    'A live route and photos on every walk',
    `Cancel free up to ${cfg.cancellation.freeHours} hours before`,
  ]

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="bg-inverse-deep px-md py-2xl text-inverse">
        <div className="mx-auto grid max-w-content items-center gap-xl md:grid-cols-2">
          <div className="flex flex-col gap-lg">
            <Eyebrow inverse>Private dog walking in Oakwood, Ohio</Eyebrow>
            <h1 className="font-serif text-title md:text-display">
              Oakwood residents caring for <span className="block font-script text-flourish font-normal text-accent md:text-display">Oakwood dogs.</span>
            </h1>
            <p className="max-w-prose text-body">Neighborhood dog walks with live updates, photos, and a route you can follow.</p>
            <div className="flex flex-wrap items-center gap-md">
              <a href="/meet" className={buttonClasses('secondary', 'lg')} data-cta="hero">
                Book a free meet and greet
              </a>
              <a href="/pricing" className="text-button uppercase text-inverse underline decoration-accent underline-offset-8">
                See pricing
              </a>
            </div>
            <ul className="flex flex-col gap-sm border-t border-accent pt-md md:flex-row md:flex-wrap md:gap-lg">
              {promises.map((p) => (
                <li key={p} className="text-small">
                  {p}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-t-full border border-accent p-sm">
            <div
              role="img"
              aria-label="Photo of a dog on a walk in Oakwood (placeholder until real photos are supplied)"
              className="aspect-photo w-full rounded-t-full bg-inverse"
            />
          </div>
        </div>
      </section>

      <section aria-label="Check your street" className="border-b border-default bg-surface px-md py-xl">
        <div className="mx-auto flex max-w-content flex-col gap-md md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-xs">
            <Eyebrow>Service area</Eyebrow>
            <p className="font-serif text-heading">See whether we walk on your street.</p>
          </div>
          <div className="md:w-1/2">
            <AreaChecker cfg={cfg} compact />
          </div>
        </div>
      </section>

      <Section label="How it works">
        <SectionTitle eyebrow="the arrangement">How it works</SectionTitle>
        <ol className="grid gap-xl md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex flex-col gap-sm border-t border-default pt-lg">
              <span className="font-serif text-price text-primary" aria-hidden="true">
                {NUMERALS[i]}
              </span>
              <h3 className="text-heading">{s.title}</h3>
              <p className="text-body text-secondary">{s.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section tone="surface" label="Services">
        <SectionTitle eyebrow="the visits">Services</SectionTitle>
        <ul className="flex flex-col">
          {SERVICES.map((s) => (
            <li key={s.key} className="grid gap-sm border-b border-default py-lg md:grid-cols-3 md:items-baseline md:gap-lg">
              <h3 className="text-heading">{s.name}</h3>
              <p className="text-body text-secondary">{s.blurb}</p>
              <p className="text-body md:text-right">
                From <span className="font-serif text-price">{formatCents(cfg.prices[s.key].recurring)}</span> on a plan,{' '}
                {formatCents(cfg.prices[s.key].oneOff)} one-time
              </p>
            </li>
          ))}
        </ul>
        <p>
          <a href="/pricing" className="text-button uppercase underline decoration-accent underline-offset-8">
            See all prices and fees
          </a>
        </p>
      </Section>

      <Section label="What you get">
        <SectionTitle eyebrow="on every walk">What you get</SectionTitle>
        <ul className="grid gap-xl sm:grid-cols-2 lg:grid-cols-4">
          {GETS.map((g) => (
            <li key={g.title} className="flex flex-col gap-sm">
              <BrassRule />
              <h3 className="text-heading">{g.title}</h3>
              <p className="text-body text-secondary">{g.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section tone="inverse" label="Why neighbors">
        <div className="grid items-center gap-xl md:grid-cols-2">
          <div className="rounded-t-full border border-accent p-sm">
            <div
              role="img"
              aria-label="Photo of an Oakwood walker (placeholder until real photos are supplied)"
              className="aspect-photo w-full rounded-t-full bg-inverse-deep"
            />
          </div>
          <div className="flex flex-col gap-lg">
            <SectionTitle eyebrow="our walkers" inverse>
              Walkers who live here
            </SectionTitle>
            <p className="max-w-prose text-body">
              Every walker is an Oakwood resident who works with us as an independent contractor. We approve each one before they can take walks, and they finish our training first.
            </p>
            <p>
              <a href="/how-we-choose-walkers" className="text-button uppercase text-inverse underline decoration-accent underline-offset-8">
                How we choose walkers
              </a>
            </p>
          </div>
        </div>
      </Section>

      <Section tone="surface" label="Get a quote">
        <SectionTitle eyebrow="your week">What a week costs</SectionTitle>
        <QuoteWidget cfg={cfg} />
      </Section>

      <Section label="Questions">
        <SectionTitle eyebrow="before you book">Questions</SectionTitle>
        <FaqAccordion items={landingFaq} />
        <p>
          <a href="/faq" className="text-button uppercase underline decoration-accent underline-offset-8">
            All questions
          </a>
        </p>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
