import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { buttonClasses, cx } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { BrassRule, Eyebrow, MeetCta, Section, SectionTitle } from '@/components/site/Chrome'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { SitePhoto } from '@/components/site/SitePhoto'
import { PhotoCarousel, TestimonialCarousel } from '@/components/site/Carousels'
import { faqs, LANDING_FAQ_IDS } from '@/content/faq'
import { FOUNDER_NOTE, TESTIMONIALS } from '@/content/proof'
import { listTestimonials, sitePhotosByPlacement } from '@/server/siteMedia'

export const metadata: Metadata = {
  title: { absolute: 'Oakwood Pet Care: private dog walking and in-home care in Oakwood, Ohio' },
  description:
    'Private, unhurried dog walks, drop-in visits and overnight stays in Oakwood, Ohio. A live route and a photo report from every visit. Begin with a complimentary introduction at your home.',
  alternates: { canonical: '/' },
}

export const dynamic = 'force-dynamic'

/** The home page: the service at its best, with room for real photos everywhere and one clear invitation. */
export default async function Home() {
  const [cfg, session, photos, dbQuotes] = await Promise.all([getConfig(), getSession().catch(() => null), sitePhotosByPlacement(), listTestimonials()])
  const items = faqs(cfg)
  const landingFaq = LANDING_FAQ_IDS.map((id) => items.find((f) => f.id === id)!).filter(Boolean)
  const site = process.env.SITE_URL ?? 'http://localhost:3000'
  const owner = session?.role === 'owner'
  const signedIn = !!session
  const primary = owner ? { href: '/app/book', label: 'Book a visit' } : signedIn ? null : { href: '/meet', label: 'Request your introduction' }
  const first = (k: keyof typeof photos) => photos[k][0] ?? null

  const quotes = [
    ...dbQuotes.map((q) => ({ id: q.id, quote: q.quote, name: q.name, detail: q.detail, photo: q.photo })),
    ...TESTIMONIALS.map((t, i) => ({ id: `static-${i}`, quote: t.quote, name: t.name, detail: t.detail ?? null, photo: null })),
  ]
  const gallery = photos.gallery
  const notProd = process.env.APP_ENV !== 'production'


  const standard = [
    {
      n: 'I',
      title: 'A familiar face',
      body: cfg.solo.enabled
        ? 'Every visit is made by our founder. The person you meet at your introduction is the person at your door, every single time.'
        : 'Your dog is cared for by a small, consistent team of Oakwood residents, each personally vetted and trained by us.',
    },
    { n: 'II', title: 'Nothing left to wonder', body: 'You are told the moment we arrive, can follow the route as it happens, and receive a photo report when your dog is home and settled.' },
    { n: 'III', title: 'Discretion, always', body: 'Keys and door codes are encrypted and revealed only for the visit itself. Your home is treated with the same care as your dog.' },
  ]

  const services = [
    { key: 'walk60' as const, photo: first('walks'), title: 'The private walk', sub: 'Thirty or sixty minutes', body: 'An unhurried walk from your door, at your dog’s pace, on the streets they love. Never grouped with other dogs.', from: Math.min(cfg.prices.walk30.recurring, cfg.prices.walk30.oneOff), oneOff: cfg.prices.walk30.oneOff },
    { key: 'dropin30' as const, photo: first('visits'), title: 'The drop-in visit', sub: 'Thirty minutes at home', body: 'Fresh water, a meal, a garden break and real company: for long workdays, recoveries and older dogs.', from: Math.min(cfg.prices.dropin30.recurring, cfg.prices.dropin30.oneOff), oneOff: cfg.prices.dropin30.oneOff },
    { key: 'overnight' as const, photo: first('stays'), title: 'The overnight stay', sub: 'While you are away', body: 'Your dog stays home, in their own bed and their own routine, with evening and morning care and a report each day.', from: Math.min(cfg.prices.overnight.recurring, cfg.prices.overnight.oneOff), oneOff: cfg.prices.overnight.oneOff },
  ]

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${site}/#business`,
    name: 'Oakwood Pet Care',
    url: site,
    logo: `${site}/apple-icon`,
    image: `${site}/opengraph-image`,
    address: { '@type': 'PostalAddress', addressLocality: 'Oakwood', addressRegion: 'OH', addressCountry: 'US' },
    areaServed: { '@type': 'City', name: 'Oakwood', containedInPlace: { '@type': 'State', name: 'Ohio' } },
    description: 'Private dog walking, drop-in visits and overnight stays in Oakwood, Ohio, with a live route and a photo report from every visit.',
    priceRange: `${formatCents(cfg.prices.checkin15.oneOff)}–${formatCents(cfg.prices.overnight.oneOff)}`,
    // Only the services and published prices; no ratings or reviews until real ones exist.
    makesOffer: services.map((s) => ({
      '@type': 'Offer',
      priceCurrency: 'USD',
      price: (s.oneOff / 100).toFixed(2),
      itemOffered: { '@type': 'Service', name: s.title.replace(/^The /, ''), description: s.body },
    })),
  }

  const c = cfg.cancellation
  const difference = [
    {
      label: 'Who comes',
      app: 'Whoever accepts the job that day, often someone new each time.',
      us: cfg.solo.enabled
        ? 'Our founder, personally, on every visit. Never a stranger.'
        : 'An Oakwood resident we have approved and trained ourselves.',
    },
    { label: 'Before the first walk', app: 'A profile and a few star ratings.', us: 'A complimentary introduction in your home, before anything is booked.' },
    { label: 'Proof of the visit', app: 'It depends on who turns up.', us: 'An arrival alert, the route live on GPS, and a photo report at drop-off. Every time.' },
    { label: 'Your keys', app: 'Door codes passed along in messages.', us: 'Encrypted, and visible only around your visit. Never sent in chat.' },
    { label: 'Distance', app: 'Whoever is free, from anywhere in the city.', us: 'Oakwood homes only, so we are always minutes away and never rushed.' },
    {
      label: 'The price',
      app: 'Booking and service fees added at checkout.',
      us: `One published rate, with no booking fee. Free to cancel ${c.freeHours} hours ahead, and never charged for a visit we miss.`,
    },
  ]

  const journey = [
    { title: 'The introduction', body: 'We come to your home to meet your dog, learn their habits and walk the route together. It is complimentary, and there is nothing to sign.' },
    { title: 'A plan around your dog', body: 'Choose single visits or a standing weekly schedule. Times are confirmed instantly and appear in your own calendar.' },
    { title: 'Peace of mind', body: 'Follow each visit live, read the report, and message us any time. Change or cancel in a tap.' },
  ]

  const assurances = [
    { title: 'Complimentary introduction', body: 'Meet us at home before anything is booked.' },
    { title: `Free cancellation up to ${cfg.cancellation.freeHours} hours`, body: 'Plans change. Your credit stays with you and never expires.' },
    { title: 'Never charged for a missed visit', body: 'If we cannot come, you are not charged. Simple as that.' },
    { title: 'Terms in plain English', body: 'Every promise here is written into our published rate sheet and terms.' },
  ]

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      {/* Hero */}
      <section className="overflow-hidden bg-inverse-deep text-inverse">
        <div className="mx-auto grid max-w-content items-center gap-2xl px-md py-2xl md:grid-cols-12 md:py-3xl">
          <div className="flex flex-col gap-lg md:col-span-7">
            <Eyebrow inverse>Private dog care · Oakwood, Ohio</Eyebrow>
            <h1 className="font-serif text-title md:text-display">
              The finest care, <em className="block text-accent">for the dearest of dogs.</em>
            </h1>
            <BrassRule />
            <p className="max-w-prose text-body md:text-heading md:font-normal">
              {cfg.solo.enabled
                ? 'Private walks, drop-in visits and overnight stays, made personally by our founder: the same trusted face at your door every time, with every visit followed live and reported in full.'
                : 'Private walks, drop-in visits and overnight stays for Oakwood’s most loved companions. Unhurried, attentive and personal, with every visit followed live and reported in full.'}
            </p>
            <div className="flex flex-col gap-sm sm:flex-row sm:items-center">
              {primary ? (
                <a href={primary.href} className={buttonClasses('secondary', 'lg')} data-cta="hero">
                  {primary.label}
                </a>
              ) : (
                <a href="/walker" className={buttonClasses('secondary', 'lg')}>
                  Open the app
                </a>
              )}
              <a href="/pricing" className="inline-flex min-h-tap items-center text-button uppercase text-inverse underline decoration-accent underline-offset-8">
                View the service menu
              </a>
            </div>
            {!signedIn ? <p className="text-small text-inverse opacity-80">Begin with a complimentary introduction at your home. Nothing is booked until you have met us.</p> : null}
          </div>
          <div className={cx('md:col-span-5', !first('hero') && 'max-md:hidden')}>
            <SitePhoto photo={first('hero')} shape="arch" priority sizes="(min-width: 768px) 40vw, 90vw" className="mx-auto w-4/5 md:w-full" label="home page, top" whenEmpty="desktop" />
          </div>
        </div>
        <div className="border-t border-accent">
          <ul className="mx-auto grid max-w-content grid-cols-2 gap-x-md gap-y-sm px-md py-md text-center text-small font-medium text-accent md:flex md:text-label md:items-center md:justify-center md:gap-lg">
            {[cfg.solo.enabled ? 'The same face, every visit' : 'Vetted Oakwood walkers', 'Live GPS on every walk', 'Encrypted keys and codes', 'Oakwood homes only'].map((t, i) => (
              <li key={t} className="flex items-center justify-center gap-lg">
                {i ? (
                  <span aria-hidden="true" className="max-md:hidden">
                    ·
                  </span>
                ) : null}
                {t}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* The standard */}
      <Section label="The Oakwood standard">
        {/* With a photo, the photo sits beside the text; without one, the title sits beside the list. */}
        <div className={cx('grid gap-2xl md:grid-cols-2', first('story') ? 'items-center' : 'items-start')}>
          <SitePhoto photo={first('story')} shape="portrait" className="order-last md:order-first" label="our standard" whenEmpty="hide" />
          <div className={cx('flex flex-col gap-xl', !first('story') && 'md:contents')}>
            <SectionTitle eyebrow="The Oakwood standard" lead="Your dog is not a booking. They are a familiar friend we look forward to seeing, and we care for them the way you would.">
              A standing appointment with someone who knows your dog.
            </SectionTitle>
            <ol className="flex flex-col">
              {standard.map((s) => (
                <li key={s.n} className="grid grid-cols-[auto_1fr] gap-md border-t border-default py-md">
                  {/* design-exception: numeral column sized to its content */}
                  <span aria-hidden="true" className="w-xl font-serif text-price italic text-accent">
                    {s.n}
                  </span>
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-heading">{s.title}</h3>
                    <p className="text-body text-secondary">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </Section>

      {/* The difference */}
      <Section tone="inverse" label="The difference">
        <SectionTitle
          inverse
          eyebrow="The difference"
          lead="Most dog walking is now booked through an app and handed to whoever accepts the job. We built the opposite: one accountable, local service you can know."
        >
          Why Oakwood owners trust us with their dogs and their keys
        </SectionTitle>
        <div>
          {/* Column heads for the side-by-side layout; phones label each line instead. */}
          <p aria-hidden="true" className="hidden gap-lg pb-sm text-label uppercase text-inverse opacity-80 md:grid md:grid-cols-12">
            <span className="col-span-3" />
            <span className="col-span-4">Booked through an app</span>
            <span className="col-span-5 text-accent">Oakwood Pet Care</span>
          </p>
          <dl className="flex flex-col" data-testid="difference">
            {difference.map((d) => (
              <div key={d.label} className="grid gap-sm border-t border-accent py-md md:grid-cols-12 md:gap-lg">
                <dt className="font-serif text-heading text-inverse md:col-span-3">{d.label}</dt>
                <dd className="m-0 text-small text-inverse opacity-80 md:col-span-4">
                  <span className="md:sr-only">Through an app: </span>
                  {d.app}
                </dd>
                <dd className="m-0 text-body text-inverse md:col-span-5">
                  <span className="text-label uppercase text-accent md:sr-only">With us: </span>
                  {d.us}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        {signedIn ? null : <MeetCta inverse cta="difference" />}
      </Section>

      {/* Services */}
      <Section tone="surface" label="Services">
        <SectionTitle eyebrow="The service menu" lead="Every service is private, one household at a time, and tailored at your introduction.">
          Care for every part of your dog’s week
        </SectionTitle>
        <ul className="grid gap-xl md:grid-cols-3">
          {services.map((s) => (
            <li key={s.key} className={cx('flex flex-col gap-md', !s.photo && 'border-t border-accent pt-md')}>
              <SitePhoto photo={s.photo} shape="portrait" sizes="(min-width: 768px) 30vw, 100vw" label={s.title.toLowerCase()} whenEmpty="hide" />
              <div className="flex flex-col gap-xs">
                <p className="text-label text-secondary">{s.sub}</p>
                <h3 className="font-serif text-price font-normal">{s.title}</h3>
                <p className="text-body text-secondary">{s.body}</p>
                <p className="text-small">
                  From <span className="font-serif text-heading">{formatCents(s.from)}</span>
                </p>
              </div>
            </li>
          ))}
        </ul>
        <p>
          <a href="/pricing" className="inline-flex min-h-tap items-center text-button uppercase underline decoration-accent underline-offset-8">
            Full service menu and rates
          </a>
        </p>
      </Section>

      {/* Happy clients */}
      {gallery.length || notProd ? (
        <Section label="Happy clients">
          <SectionTitle eyebrow="Our clients" lead="A few of the dogs we are lucky enough to know.">
            The happiest clients in Oakwood
          </SectionTitle>
          {gallery.length ? (
            <PhotoCarousel photos={gallery} label="Photos of our clients" />
          ) : (
            <p data-placeholder="P-2" className="rounded-card border border-dashed border-control p-lg text-small text-secondary">
              Photos of your clients’ dogs appear here as a carousel once you add them in the admin console under Site photos and reviews. Until then this section is
              left off the live site. This box shows only on the test copy.
            </p>
          )}
        </Section>
      ) : null}

      {/* Reviews */}
      {quotes.length || notProd ? (
        <Section tone="tint" label="What clients say">
          <SectionTitle eyebrow="In their words">What our clients say</SectionTitle>
          {quotes.length ? (
            <TestimonialCarousel quotes={quotes} />
          ) : (
            <p data-placeholder="P-1" className="rounded-card border border-dashed border-control p-lg text-small text-secondary">
              Client reviews appear here, with their dog’s photo, as soon as you add them in the admin console under Site photos and reviews. This box shows only on the test copy.
            </p>
          )}
        </Section>
      ) : null}

      {/* Journey */}
      <Section label="How we begin">
        <div className="grid gap-2xl md:grid-cols-2 md:items-start">
          <div className="flex flex-col gap-lg md:sticky md:top-2xl">
            <SectionTitle eyebrow="How we begin" lead="From the first hello to the first walk, usually within the week.">
              An introduction, then a routine your dog will love
            </SectionTitle>
            {signedIn ? null : <MeetCta cta="journey" />}
          </div>
          <ol className="flex flex-col">
            {journey.map((s, i) => (
              <li key={s.title} className="flex gap-lg border-t border-default py-lg">
                <span aria-hidden="true" className="w-lg shrink-0 font-serif text-title italic leading-none text-accent">
                  {i + 1}
                </span>
                <div className="flex flex-col gap-xs">
                  <h3 className="text-heading">{s.title}</h3>
                  <p className="text-body text-secondary">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Section>

      {/* Founder */}
      {FOUNDER_NOTE || photos.founder.length || notProd ? (
        <Section tone="surface" label="A personal note">
          <div className="grid items-center gap-2xl md:grid-cols-5">
            <SitePhoto photo={first('founder')} shape="arch" className="mx-auto w-4/5 md:col-span-2 md:w-full" label="the founder" whenEmpty="desktop" />
            <div className="flex flex-col gap-lg md:col-span-3">
              <Eyebrow>A personal note</Eyebrow>
              {FOUNDER_NOTE ? (
                <>
                  <blockquote className="m-0 font-serif text-heading font-normal italic md:text-title">{FOUNDER_NOTE.note}</blockquote>
                  <p className="text-label text-secondary">
                    {FOUNDER_NOTE.name}, {FOUNDER_NOTE.role}
                  </p>
                </>
              ) : (
                <>
                  <h2 className="font-serif text-title">Known to you, close to home.</h2>
                  <p className="text-body text-secondary">
                    Oakwood Pet Care was founded on a simple belief: that the people who care for your dog should be known to you, live nearby, and treat every visit as if
                    it were their own dog waiting at the door.
                  </p>
                </>
              )}
              <a href="/about" className="inline-flex min-h-tap items-center self-start text-button uppercase underline decoration-accent underline-offset-8">
                Our story
              </a>
            </div>
          </div>
        </Section>
      ) : null}

      {/* Assurances */}
      <Section label="Our assurances">
        <SectionTitle eyebrow="Our assurances" lead={<>Written into our <a href="/rates" className="underline underline-offset-4">rate sheet and terms</a>.</>}>
          Peace of mind, by design
        </SectionTitle>
        <ul className="grid gap-lg sm:grid-cols-2 lg:grid-cols-4">
          {assurances.map((a) => (
            <li key={a.title} className="flex flex-col gap-sm border-t border-accent pt-md">
              <h3 className="font-serif text-heading font-normal">{a.title}</h3>
              <p className="text-small text-secondary">{a.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      {/* Questions */}
      <Section tone="surface" label="Questions">
        <SectionTitle eyebrow="Questions">Before we meet</SectionTitle>
        <FaqAccordion items={landingFaq} />
        <p>
          <a href="/faq" className="text-button uppercase underline decoration-accent underline-offset-8">
            All questions
          </a>
        </p>
      </Section>

      {/* Closing */}
      <section className="relative overflow-hidden bg-inverse-deep text-inverse">
        {first('closing') ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={first('closing')!.url} alt="" aria-hidden="true" loading="lazy" className="absolute inset-0 size-full object-cover opacity-35" />
          </>
        ) : null}
        <div className={cx('relative mx-auto flex max-w-prose flex-col items-center gap-lg px-md py-3xl text-center')}>
          <Eyebrow inverse>Oakwood Pet Care</Eyebrow>
          <h2 className="font-serif text-title md:text-display">Your dog’s favorite part of the day begins here.</h2>
          <BrassRule center />
          <p className="text-body">
            {owner ? 'Choose a time that suits you. We will take care of the rest.' : 'Begin with a complimentary introduction at your home. There is no cost and no obligation.'}
          </p>
          {primary ? (
            <a href={primary.href} className={buttonClasses('secondary', 'lg')} data-cta="closing">
              {primary.label}
            </a>
          ) : null}
        </div>
      </section>
    </>
  )
}
