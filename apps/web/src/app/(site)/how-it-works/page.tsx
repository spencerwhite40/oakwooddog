import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { SitePhoto } from '@/components/site/SitePhoto'
import { sitePhotosByPlacement } from '@/server/siteMedia'

export const metadata: Metadata = {
  title: 'How it works',
  description: 'From a complimentary introduction at your home to a walk you can follow live: how Oakwood Pet Care works, step by step.',
  alternates: { canonical: '/how-it-works' },
}

type Step = { title: string; you: string; us: string; link: { href: string; label: string } }

/** The five steps, with the second column written for whoever makes the visit. */
function steps(solo: boolean): Step[] {
  return [
    {
      title: 'The introduction',
      you: 'Send one short form. We come to your home to meet your dog, and it is complimentary.',
      us: solo
        ? 'Learns your dog’s routine, how to get in, and what they love or would rather avoid.'
        : 'Nothing yet. A walker sees your dog only after taking one of your walks.',
      link: { href: '/meet', label: 'Request your introduction' },
    },
    {
      title: 'Set up your dog',
      you: 'Tell us about your dog once, and how to get in. Add a card.',
      us: solo
        ? 'Keeps your dog’s profile to hand on every visit. Keys and door codes are encrypted and shown only for the visit itself.'
        : 'Reads the dog profile for each walk they take. Home access details show only for that walk.',
      link: { href: '/what-to-expect#what-we-ask', label: 'What we ask of you' },
    },
    {
      title: 'Book',
      you: 'Choose single visits or a standing weekly plan. You see the full price first.',
      us: solo
        ? 'Confirms your time straight away. Every visit appears in the app, and in your own calendar if you like.'
        : 'An approved Oakwood walker takes the walk from our board. You see their first name and photo.',
      link: { href: '/pricing', label: 'See prices' },
    },
    {
      title: 'Walk with live updates',
      you: 'Get an alert on arrival and follow the route live.',
      us: solo ? 'Arrives at your door, walks your dog at their pace, and sends the halfway photo and a note.' : 'Checks in at your door, walks your dog, and sends the halfway photo and a note.',
      link: { href: '/what-to-expect', label: 'What a walk looks like' },
    },
    {
      title: 'Report with photos',
      you: 'Get a photo and a note once your dog is home.',
      us: 'Locks up when leaving and sends the drop-off photo and a note.',
      link: { href: '/what-to-expect#after', label: 'After the walk' },
    },
  ]
}

/** M-03 */
export default async function HowItWorksPage() {
  const [cfg, session, photos] = await Promise.all([getConfig(), getSession().catch(() => null), sitePhotosByPlacement()])
  const solo = cfg.solo.enabled
  return (
    <>
      <Section>
        <PageTitle eyebrow="Five steps" title="How it works" lead="We meet first. After that, you see every visit as it happens." />
      </Section>

      <Section label="Steps" className="pt-0 md:pt-0">
        <ol className="flex flex-col gap-md">
          {steps(solo).map((s, i) => (
            <li key={s.title}>
              <Card className="flex flex-col gap-md">
                <div className="flex items-baseline gap-md">
                  <span className="font-serif text-price text-accent">{i + 1}</span>
                  <h2 className="text-heading">{s.title}</h2>
                </div>
                <div className="grid gap-md md:grid-cols-2">
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-label uppercase text-secondary">You</h3>
                    <p className="text-body">{s.you}</p>
                  </div>
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-label uppercase text-secondary">{solo ? 'Our founder' : 'Your walker'}</h3>
                    <p className="text-body">{s.us}</p>
                  </div>
                </div>
                <p>
                  <a href={s.link.href} className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
                    {s.link.label}
                  </a>
                </p>
              </Card>
            </li>
          ))}
        </ol>
        {session ? null : <MeetCta cta="how-it-works" />}
      </Section>

      <Section tone="surface" label="What you see live">
        <div className="grid items-center gap-xl md:grid-cols-2">
          <SitePhoto photo={photos.walks[0]} shape="photo" label="walks" whenEmpty="desktop" />
          <div className="flex flex-col gap-md">
            <SectionTitle eyebrow="Followed live">During the walk</SectionTitle>
            <p className="max-w-prose text-body">Arrived, walking, halfway, heading home. Each step is timed, and the map shows the route as it is walked.</p>
          </div>
        </div>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
