import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getSession } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { SitePhoto } from '@/components/site/SitePhoto'
import { sitePhotosByPlacement } from '@/server/siteMedia'
import { FOUNDER_NOTE } from '@/content/proof'

export const metadata: Metadata = {
  title: 'About',
  description: 'Oakwood Pet Care is a private dog care service for Oakwood, Ohio: unhurried walks, drop-in visits and overnight stays, each one followed live.',
  alternates: { canonical: '/about' },
}

const VALUES = [
  { title: 'Known, never anonymous', body: 'You meet us at home before anything is booked, and the same familiar face comes to your door.' },
  { title: 'Transparent by nature', body: 'Every rate is published, and you see the full price before you confirm. No surprises, ever.' },
  { title: 'Every moment, visible', body: 'Arrival, the route as it happens, and a photo report when your dog is home and settled.' },
  { title: 'Your home, respected', body: 'Keys and codes are encrypted and revealed only for the visit itself. We leave everything as we found it.' },
]

/** M-10 */
export default async function AboutPage() {
  const [cfg, session, photos] = await Promise.all([getConfig(), getSession().catch(() => null), sitePhotosByPlacement()])
  return (
    <>
      <Section>
        <PageTitle eyebrow="About us" title="Exceptional care, close to home" lead={cfg.solo.enabled ? 'Private dog care, by someone who knows your dog by name.' : 'A small, devoted team of Oakwood residents.'} />
      </Section>

      <Section label="Our story" className="pt-0 md:pt-0">
        <div className="grid items-center gap-2xl md:grid-cols-2">
          <SitePhoto photo={photos.founder[0]} shape="arch" className="mx-auto w-4/5 md:w-full" label="the founder" whenEmpty="desktop" />
          <div className="flex flex-col gap-md">
            <SectionTitle eyebrow="Our story">Founded on a simple belief</SectionTitle>
            {FOUNDER_NOTE ? (
              <figure className="m-0 flex flex-col gap-sm">
                <blockquote className="m-0 font-serif text-heading font-normal italic">{FOUNDER_NOTE.note}</blockquote>
                <figcaption className="text-label text-secondary">
                  {FOUNDER_NOTE.name}, {FOUNDER_NOTE.role}
                </figcaption>
              </figure>
            ) : null}
            <p className="text-body text-secondary">
              The people who care for your dog should be known to you, live close by, and treat every visit as if their own dog were waiting at the door. Oakwood Pet Care
              exists to offer exactly that: private, unhurried care from one accountable local service, with every visit followed live and reported in full. No app
              marketplace, no rotating strangers, and no booking fees.
            </p>
            <p className="text-small text-secondary">Oakwood Pet Care is an independent local business and is not affiliated with the City of Oakwood.</p>
          </div>
        </div>
      </Section>

      {photos.story[0] || photos.walks[0] || photos.visits[0] ? (
        <Section tone="surface" label="Out and about" className="py-xl md:py-2xl">
          <div className="grid gap-md md:grid-cols-3">
            <SitePhoto photo={photos.story[0]} shape="portrait" label="our standard" whenEmpty="hide" />
            <SitePhoto photo={photos.walks[0]} shape="portrait" label="walks" whenEmpty="hide" />
            <SitePhoto photo={photos.visits[0]} shape="portrait" label="drop-in visits" whenEmpty="hide" />
          </div>
        </Section>
      ) : null}

      <Section tone="tint" label="Our promise">
        <SectionTitle>{cfg.solo.enabled ? 'One familiar face, every visit' : 'Oakwood residents only'}</SectionTitle>
        <p className="max-w-prose text-body">
          {cfg.solo.enabled
            ? 'Our founder makes every visit, so the person you meet at your introduction is the person at your door, every time. It means fewer people with access to your home, and one person who already knows your dog by name.'
            : 'Every walker is an Oakwood resident who works with us as an independent contractor. We approve each one before they can take walks, and they finish our training first.'}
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
