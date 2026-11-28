import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getSession } from '@/lib/auth'
import { ClosingBand, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { PhotoPlaceholder } from '@/components/site/Placeholder'

export const metadata: Metadata = {
  title: 'About',
  description: 'Oakwood Pet Care is a dog-walking service for Oakwood, Ohio, with walkers who live in Oakwood.',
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
        <PageTitle title="About Oakwood Pet Care" />
      </Section>

      <Section label="Our story" className="pt-0">
        <div className="grid items-center gap-lg md:grid-cols-2">
          <div className="flex flex-col gap-md">
            <SectionTitle>Our story</SectionTitle>
            <p className="text-body">
              Oakwood Pet Care is a dog-walking service for Oakwood, Ohio. We built it so you can hand your key to a neighbor and still see every walk: when your walker
              arrives, the route, and a photo of your dog along the way.
            </p>
            <p className="text-body">Oakwood Pet Care is a local business and is not affiliated with the City of Oakwood.</p>
          </div>
          <PhotoPlaceholder label="Photo of the Oakwood Pet Care team" />
        </div>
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
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
