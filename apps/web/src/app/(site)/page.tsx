import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { BrassRule, ClosingBand, Eyebrow, MeetCta, Section, SectionTitle } from '@/components/site/Chrome'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { AreaChecker } from '@/components/site/AreaChecker'
import { QuoteWidget } from '@/components/site/QuoteWidget'
import { ContentSlot } from '@/components/site/Placeholder'
import { faqs, LANDING_FAQ_IDS } from '@/content/faq'
import { SERVICES } from '@/content/services'
import { TESTIMONIALS } from '@/content/proof'

export const metadata: Metadata = {
  title: { absolute: 'Oakwood Pet Care: private dog walking by Oakwood neighbors' },
  description:
    'Private dog walks in Oakwood, Ohio by approved, trained Oakwood residents. Arrival alerts, a live route map and photos from every walk. Start with a free meet and greet.',
  alternates: { canonical: '/' },
}

const NUMERALS = ['I', 'II', 'III']

const STEPS = [
  {
    title: 'Meet us, free.',
    body: 'We come to your home, meet your dog, learn the routine and test how your walker will get in. No card, no commitment.',
  },
  {
    title: 'Choose your walks.',
    body: 'Book one-time walks whenever you need them, or a weekly plan at a lower price. You see the full price before you pay.',
  },
  {
    title: 'Follow along.',
    body: 'You hear the moment your walker arrives, watch the route live, and get photos and a note when your dog is home.',
  },
]

/** M-01 as a funnel: promise, proof, plan, price, promises in writing, questions, one action. */
export default async function Home() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const items = faqs(cfg)
  const landingFaq = LANDING_FAQ_IDS.map((id) => items.find((f) => f.id === id)!).filter(Boolean)
  const site = process.env.SITE_URL ?? 'http://localhost:3000'
  const days = cfg.support.replyBusinessDays
  const reply = `We reply within ${days} business day${days === 1 ? '' : 's'}.`
  const note = `Free. No account or card needed. ${reply}`
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: 'Oakwood Pet Care',
    url: site,
    areaServed: 'Oakwood, Ohio',
    description: 'Private dog walks by Oakwood residents, with arrival alerts, a live route map and photos from every walk.',
  }
  const promises = ['Free meet and greet at your home', `Cancel free up to ${cfg.cancellation.freeHours} hours before`, 'Missed walks are never charged']

  const pillars = [
    { title: 'A neighbor at your door', body: `Every walker lives in Oakwood. We approve each one ourselves, and each passes our training quiz (at least ${cfg.training.passPct}%) before a first walk.` },
    { title: 'Proof of every walk', body: 'An alert when they arrive, the route live on a map, a halfway photo, a drop-off photo and a note. Nothing to take on faith.' },
    { title: 'Your key, kept private', body: `Door and key details are encrypted and shown only to the walker on your walk, until ${cfg.access.revealWindowHoursAfterWalk} hours after it. Never in chat.` },
    { title: 'One price, shown up front', body: 'Every fee is on the pricing page, and you see the full price before you pay. No surprises on your card.' },
  ]

  const guarantees = [
    { title: 'The meet and greet is free', body: 'Meet us at home before you book anything. If we are not right for your dog, you owe nothing.' },
    { title: `Cancel free up to ${cfg.cancellation.freeHours} hours ahead`, body: 'Plans change. Cancel in the app with that much notice and you pay nothing.' },
    { title: 'Never charged for a walk we miss', body: 'If we miss a walk, nobody takes it, or the weather stops it, you are credited in full or refunded to your card.' },
    { title: 'Credit that never expires', body: 'Any credit applies to your next charge automatically, whenever that is.' },
    {
      title: 'No lock-in for one-time walks',
      body: `Book a single walk any time. Plans have a ${cfg.recurring.minWeeks}-week minimum, then pause or cancel whenever you like.`,
    },
  ]

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="bg-inverse-deep px-md py-2xl text-inverse">
        <div className="mx-auto grid max-w-content items-center gap-xl md:grid-cols-2">
          <div className="flex flex-col gap-lg">
            <Eyebrow inverse>Private dog walking in Oakwood, Ohio</Eyebrow>
            <h1 className="font-serif text-title md:text-display">
              A neighbor walks your dog. <span className="block font-script text-flourish font-normal text-accent md:text-display">You see every step.</span>
            </h1>
            <p className="max-w-prose text-body">
              Private walks by approved, trained Oakwood residents. You get an alert when they arrive, the route live on a map, and photos from every walk, so you never
              have to wonder how your dog&apos;s day went.
            </p>
            {session?.role === 'owner' ? (
              <a href="/app/book" className="text-button uppercase text-inverse underline decoration-accent underline-offset-8">
                Book a walk
              </a>
            ) : (
              <div className="flex flex-col gap-md sm:flex-row sm:items-start sm:gap-lg">
                <MeetCta inverse cta="hero" note={note} />
                <a href="/pricing" className="inline-flex min-h-tap items-center text-button uppercase text-inverse underline decoration-accent underline-offset-8">
                  See prices
                </a>
              </div>
            )}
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
            <p className="font-serif text-heading">Is your street on our route?</p>
            <p className="text-small text-secondary">Oakwood and up to {cfg.surcharges.serviceAreaMiles} miles beyond, at no extra fee.</p>
          </div>
          <div className="md:w-1/2">
            <AreaChecker cfg={cfg} compact />
          </div>
        </div>
      </section>

      <Section label="Why owners choose us">
        <div className="grid gap-xl md:grid-cols-2 md:items-end">
          <SectionTitle eyebrow="the difference">Handing over your key should not mean hoping for the best.</SectionTitle>
          <p className="max-w-prose text-body text-secondary">
            You should know who has your key, when they came, how long they stayed and how your dog did. With Oakwood Pet Care, you know all four, on every walk.
          </p>
        </div>
        <ul className="grid gap-xl sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((g) => (
            <li key={g.title} className="flex flex-col gap-sm">
              <BrassRule />
              <h3 className="text-heading">{g.title}</h3>
              <p className="text-body text-secondary">{g.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section tone="surface" label="What owners say">
        <SectionTitle eyebrow="in their words">What Oakwood owners say</SectionTitle>
        {TESTIMONIALS.length ? (
          <ul className="grid gap-xl md:grid-cols-3">
            {TESTIMONIALS.map((t) => (
              <li key={t.name}>
                <figure className="flex h-full flex-col gap-md border-t border-accent pt-lg">
                  <blockquote className="font-serif text-heading font-normal">&ldquo;{t.quote}&rdquo;</blockquote>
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
            Two or three real quotes from Oakwood clients, with the name each client agreed to. Add them in content/proof.ts. This box never shows on the live site.
          </ContentSlot>
        )}
      </Section>

      <Section label="How it works">
        <SectionTitle eyebrow="the arrangement">Three steps to your first walk</SectionTitle>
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
        {session ? null : <MeetCta cta="steps" note={note} />}
      </Section>

      <Section tone="surface" label="Services">
        <SectionTitle eyebrow="the visits">Priced per visit. Nothing hidden.</SectionTitle>
        <ul className="flex flex-col">
          {SERVICES.map((s) => (
            <li key={s.key} className="grid gap-sm border-b border-default py-lg md:grid-cols-3 md:items-baseline md:gap-lg">
              <h3 className="text-heading">{s.name}</h3>
              <p className="text-body text-secondary">{s.blurb}</p>
              <p className="text-body md:text-right">
                <span className="font-serif text-price">{formatCents(cfg.prices[s.key].recurring)}</span> on a plan, {formatCents(cfg.prices[s.key].oneOff)} one-time
              </p>
            </li>
          ))}
        </ul>
        <p>
          <a href="/pricing" className="text-button uppercase underline decoration-accent underline-offset-8">
            See every price and fee
          </a>
        </p>
      </Section>

      <Section tone="inverse" label="Our walkers">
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
              Not a stranger from across town
            </SectionTitle>
            <p className="max-w-prose text-body">
              Your walker lives in Oakwood and knows the streets your dog walks. We approve every walker ourselves. Each one works with us as an independent contractor,
              signs our walker terms and passes our training before a first walk.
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
        <SectionTitle eyebrow="your week">See your week before you commit</SectionTitle>
        <QuoteWidget cfg={cfg} />
      </Section>

      <Section tone="tint" label="Our promises">
        <div className="grid gap-xl md:grid-cols-2 md:items-end">
          <SectionTitle eyebrow="in writing">Every promise, in writing</SectionTitle>
          <p className="max-w-prose text-body">
            These are the terms you sign up to, not marketing. You can read every one on our{' '}
            <a href="/rates" className="underline underline-offset-4">
              rate sheet and terms
            </a>
            .
          </p>
        </div>
        <ul className="grid gap-lg md:grid-cols-2 lg:grid-cols-3">
          {guarantees.map((g) => (
            <li key={g.title} className="flex flex-col gap-xs border-t border-accent pt-md">
              <h3 className="text-heading">{g.title}</h3>
              <p className="text-body text-secondary">{g.body}</p>
            </li>
          ))}
        </ul>
        {session ? null : <MeetCta cta="promises" note={note} />}
      </Section>

      <Section label="Questions">
        <SectionTitle eyebrow="before you book">Questions owners ask first</SectionTitle>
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
