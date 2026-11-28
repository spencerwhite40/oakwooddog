import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { ContentSlot, PhotoPlaceholder } from '@/components/site/Placeholder'
import { FOUNDER_NOTE } from '@/content/proof'

export const metadata: Metadata = {
  title: 'About',
  description: 'Oakwood Pet Care is a private dog-walking service for Oakwood, Ohio. Every walker lives in Oakwood, and you see every walk as it happens.',
  alternates: { canonical: '/about' },
}

const VALUES = [
  { title: 'Neighbors, not strangers', body: 'Every walker lives in Oakwood. The person at your door lives nearby.' },
  { title: 'Prices you can see', body: 'Every fee is on the pricing page, and you see the full price before you pay.' },
  { title: 'You always know where things stand', body: 'Booked, walker assigned, arrived, walking, home. You see each step as it happens.' },
  { title: 'Your home stays private', body: 'Access details are encrypted and shown only to the walker on your walk, for that walk.' },
]

/** M-10 */
export default async function AboutPage() {
  const session = await getSession().catch(() => null)
  return (
    <>
      <Section>
        <PageTitle eyebrow="About us" title="Built for Oakwood, by Oakwood" lead="A dog-walking service for one town, with walkers who live in it." />
      </Section>

      <Section label="Our story" className="pt-0">
        <div className="grid items-center gap-lg md:grid-cols-2">
          <div className="flex flex-col gap-md">
            <SectionTitle>Our story</SectionTitle>
            <p className="text-body">
              Oakwood Pet Care is a private dog-walking service for Oakwood, Ohio. We built it around one idea: you should be able to hand your key to a neighbor and still
              see every walk. When your walker arrives, the route they take, and a photo of your dog along the way.
            </p>
            <p className="text-body">Oakwood Pet Care is a local business and is not affiliated with the City of Oakwood.</p>
          </div>
          <PhotoPlaceholder label="Photo of the Oakwood Pet Care team" />
        </div>
        {FOUNDER_NOTE ? (
          <figure className="flex max-w-prose flex-col gap-sm border-l border-accent pl-md">
            <blockquote className="font-serif text-heading font-normal">{FOUNDER_NOTE.note}</blockquote>
            <figcaption className="text-small text-secondary">
              {FOUNDER_NOTE.name}, {FOUNDER_NOTE.role}
            </figcaption>
          </figure>
        ) : (
          <ContentSlot id="P-2" title="founder's note">
            Three or four sentences in your own words: who you are, your link to Oakwood, and why you started this. Add it in content/proof.ts. This box never shows on the
            live site.
          </ContentSlot>
        )}
      </Section>

      <Section tone="tint" label="Our promise">
        <SectionTitle>Oakwood residents only</SectionTitle>
        <p className="max-w-prose text-body">
          Every walker is an Oakwood resident who works with us as an independent contractor. We approve each one before they can take walks, and they finish our training
          first.
        </p>
      </Section>

      <Section label="What we value">
        <SectionTitle>What we value</SectionTitle>
        <ul className="grid gap-md md:grid-cols-2">
          {VALUES.map((v) => (
            <li key={v.title}>
              <Card className="flex h-full flex-col gap-xs">
                <h3 className="text-heading">{v.title}</h3>
                <p className="text-body text-secondary">{v.body}</p>
              </Card>
            </li>
          ))}
        </ul>
        {session ? null : <MeetCta cta="about" />}
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
