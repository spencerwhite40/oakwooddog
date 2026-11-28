import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card, buttonClasses } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, Section, SectionTitle } from '@/components/site/Chrome'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { AreaChecker } from '@/components/site/AreaChecker'
import { QuoteWidget } from '@/components/site/QuoteWidget'
import { faqs, LANDING_FAQ_IDS } from '@/content/faq'
import { SERVICES } from '@/content/services'

export const metadata: Metadata = {
  title: { absolute: 'Oakwood Pet Care: Oakwood residents caring for Oakwood dogs' },
  alternates: { canonical: '/' },
}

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

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <Section className="py-2xl">
        <div className="grid items-center gap-xl md:grid-cols-2">
          <div className="flex flex-col gap-md">
            <h1 className="font-serif text-display">Oakwood residents caring for Oakwood dogs.</h1>
            <p className="text-body text-secondary">Neighborhood dog walks with live updates, photos, and a route you can follow.</p>
            <div>
              <a href="/meet" className={buttonClasses('primary', 'lg')} data-cta="hero">
                Book a free meet and greet
              </a>
            </div>
            <AreaChecker cfg={cfg} compact />
          </div>
          <div
            role="img"
            aria-label="Photo of a dog on a walk in Oakwood (placeholder until real photos are supplied)"
            className="aspect-photo w-full rounded-card bg-accent-tint"
          />
        </div>
      </Section>

      <Section tone="surface" label="How it works">
        <SectionTitle>How it works</SectionTitle>
        <ol className="grid gap-md md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <Card className="flex h-full flex-col gap-sm">
                <span className="font-serif text-price text-primary">{i + 1}</span>
                <h3 className="text-heading">{s.title}</h3>
                <p className="text-body text-secondary">{s.body}</p>
              </Card>
            </li>
          ))}
        </ol>
      </Section>

      <Section label="Services">
        <SectionTitle>Services</SectionTitle>
        <ul className="grid gap-md md:grid-cols-3">
          {SERVICES.map((s) => (
            <li key={s.key}>
              <Card className="flex h-full flex-col gap-sm">
                <h3 className="text-heading">{s.name}</h3>
                <p className="text-body text-secondary">{s.blurb}</p>
                <p className="mt-auto text-body">
                  From <span className="font-serif text-price">{formatCents(cfg.prices[s.key].recurring)}</span> on a plan,{' '}
                  {formatCents(cfg.prices[s.key].oneOff)} one-time
                </p>
              </Card>
            </li>
          ))}
        </ul>
        <p>
          <a href="/pricing" className="text-body underline underline-offset-4">
            See all prices and fees
          </a>
        </p>
      </Section>

      <Section tone="surface" label="What you get">
        <SectionTitle>What you get</SectionTitle>
        <ul className="grid gap-md sm:grid-cols-2 lg:grid-cols-4">
          {GETS.map((g) => (
            <li key={g.title}>
              <Card className="flex h-full flex-col gap-xs">
                <h3 className="text-heading">{g.title}</h3>
                <p className="text-body text-secondary">{g.body}</p>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section tone="tint" label="Why neighbors">
        <SectionTitle>Walkers who live here</SectionTitle>
        <p className="max-w-prose text-body">
          Every walker is an Oakwood resident who works with us as an independent contractor. We approve each one before they can take walks, and they finish our training first.
        </p>
        <p>
          <a href="/how-we-choose-walkers" className="text-body underline underline-offset-4">
            How we choose walkers
          </a>
        </p>
      </Section>

      <Section label="Get a quote">
        <SectionTitle>What a week costs</SectionTitle>
        <QuoteWidget cfg={cfg} />
      </Section>

      <Section tone="surface" label="Questions">
        <SectionTitle>Questions</SectionTitle>
        <FaqAccordion items={landingFaq} />
        <p>
          <a href="/faq" className="text-body underline underline-offset-4">
            All questions
          </a>
        </p>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
