import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { BrassRule, ClosingBand, Eyebrow, MeetCta, Section, SectionTitle } from '@/components/site/Chrome'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { ContentSlot } from '@/components/site/Placeholder'
import { faqs, LANDING_FAQ_IDS } from '@/content/faq'
import { SERVICES } from '@/content/services'
import { TESTIMONIALS } from '@/content/proof'

export const metadata: Metadata = {
  title: { absolute: 'Oakwood Pet Care: private dog walking in Oakwood, Ohio' },
  description: 'Private dog walks by trained Oakwood residents, with a live route and photos from every walk. Start with a free meet and greet at your home.',
  alternates: { canonical: '/' },
}

const STEPS = [
  { title: 'Meet', body: 'We visit your home and meet your dog. It costs nothing.' },
  { title: 'Book', body: 'Choose single walks, or a weekly plan for less.' },
  { title: 'Follow', body: 'Watch the walk live, then get a photo once your dog is home.' },
]

/** M-01: a short, quiet page with one action, the free meet and greet. */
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
    description: cfg.solo.enabled
      ? 'Private dog walks in Oakwood, Ohio, by the owner personally, with a live route and photos from every walk.'
      : 'Private dog walks by Oakwood residents, with a live route and photos from every walk.',
  }

  const pillars = [
    cfg.solo.enabled
      ? { title: 'One person, every walk', body: 'The owner walks every dog personally. You meet first, and the same face comes to your door each time.' }
      : { title: 'Neighbors, not strangers', body: 'Every walker lives in Oakwood, and each one is approved and trained by us.' },
    { title: 'Every walk, visible', body: 'An alert when they arrive, the route as it happens, and photos at the end.' },
    { title: 'Your key, kept private', body: 'Access details are encrypted and shown only to the walker on your walk.' },
  ]

  const promises = [
    'The meet and greet is free',
    `Cancel free up to ${cfg.cancellation.freeHours} hours ahead`,
    'Never charged for a walk we miss',
    'Credit never expires',
  ]

  const showProof = TESTIMONIALS.length > 0 || process.env.NODE_ENV !== 'production'

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="bg-inverse-deep px-md py-3xl text-inverse">
        <div className="mx-auto flex max-w-prose flex-col items-center gap-lg text-center">
          <Eyebrow inverse>Oakwood, Ohio</Eyebrow>
          <h1 className="font-serif text-title md:text-display">
            Private dog walking, <em className="block text-accent">close to home.</em>
          </h1>
          <BrassRule center />
          <p className="text-body">
            {cfg.solo.enabled ? 'Walked by the owner, every time.' : 'Walkers who live in Oakwood.'} A live route and photos from every walk.
          </p>
          {session?.role === 'owner' ? (
            <a href="/app/book" className="text-button uppercase text-inverse underline decoration-accent underline-offset-8">
              Book a walk
            </a>
          ) : (
            <MeetCta inverse center cta="hero" />
          )}
        </div>
      </section>

      <Section label="Why owners choose us">
        <ul className="grid gap-xl md:grid-cols-3">
          {pillars.map((g) => (
            <li key={g.title} className="flex flex-col gap-md">
              <BrassRule />
              <h2 className="text-heading">{g.title}</h2>
              <p className="text-body text-secondary">{g.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      {showProof ? (
        <Section tone="surface" label="What owners say">
          <SectionTitle eyebrow="From our clients">In their words</SectionTitle>
          {TESTIMONIALS.length ? (
            <ul className="grid gap-xl md:grid-cols-3">
              {TESTIMONIALS.map((t) => (
                <li key={t.name}>
                  <figure className="flex h-full flex-col gap-md border-t border-accent pt-lg">
                    <blockquote className="font-serif text-heading font-normal italic">&ldquo;{t.quote}&rdquo;</blockquote>
                    <figcaption className="text-small text-secondary">
                      {t.name}
                      {t.detail ? `, ${t.detail}` : ''}
                    </figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          ) : (
            <ContentSlot id="P-1" title="client testimonials">
              Two or three real quotes from Oakwood clients, with the name each client agreed to. Add them in content/proof.ts. This section never shows on the live site
              until it has quotes.
            </ContentSlot>
          )}
        </Section>
      ) : null}

      <Section label="How it works">
        <SectionTitle eyebrow="How it works">Three steps.</SectionTitle>
        <ol className="grid gap-xl md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex flex-col gap-sm border-t border-default pt-lg">
              <span className="font-serif text-price italic text-secondary" aria-hidden="true">
                {i + 1}
              </span>
              <h3 className="text-heading">{s.title}</h3>
              <p className="text-body text-secondary">{s.body}</p>
            </li>
          ))}
        </ol>
        {session ? null : <MeetCta cta="steps" />}
      </Section>

      <Section tone="surface" label="Pricing">
        <SectionTitle eyebrow="Pricing">Priced per visit.</SectionTitle>
        <ul className="flex flex-col border-t border-default">
          {SERVICES.map((s) => (
            <li key={s.key} className="flex flex-col gap-xs border-b border-default py-lg md:flex-row md:items-baseline md:justify-between md:gap-lg">
              <div className="flex flex-col gap-xs">
                <h3 className="text-heading">{s.name}</h3>
                <p className="text-small text-secondary">{s.blurb}</p>
              </div>
              <p className="text-body md:text-right">
                <span className="font-serif text-price">{formatCents(cfg.prices[s.key].oneOff)}</span>
                <span className="text-secondary">, or {formatCents(cfg.prices[s.key].recurring)} on a plan</span>
              </p>
            </li>
          ))}
        </ul>
        <p>
          <a href="/pricing" className="text-button uppercase underline decoration-accent underline-offset-8">
            All prices and fees
          </a>
        </p>
      </Section>

      <Section label="Our promises">
        <div className="grid gap-xl md:grid-cols-2 md:items-start">
          <SectionTitle
            eyebrow="Our terms"
            lead={
              <>
                Each one is written into our{' '}
                <a href="/rates" className="underline underline-offset-4">
                  rate sheet and terms
                </a>
                .
              </>
            }
          >
            In writing.
          </SectionTitle>
          <ul className="flex flex-col border-t border-default">
            {promises.map((p) => (
              <li key={p} className="border-b border-default py-md font-serif text-heading font-normal">
                {p}
              </li>
            ))}
          </ul>
        </div>
        {session ? null : <MeetCta cta="promises" />}
      </Section>

      <Section tone="surface" label="Questions">
        <SectionTitle eyebrow="Questions">Before you book</SectionTitle>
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
