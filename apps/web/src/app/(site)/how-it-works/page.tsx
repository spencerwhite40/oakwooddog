import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { PhotoPlaceholder } from '@/components/site/Placeholder'

export const metadata: Metadata = {
  title: 'How it works',
  description: 'From a complimentary introduction at your home to a walk you can follow live: how Oakwood Pet Care works, step by step.',
  alternates: { canonical: '/how-it-works' },
}

const STEPS = [
  {
    title: 'Meet and greet',
    you: 'Send one short form. We visit your home and meet your dog. It costs nothing.',
    walker: 'Nothing yet. A walker sees your dog only after taking one of your walks.',
    link: { href: '/meet', label: 'Request your introduction' },
  },
  {
    title: 'Set up your dog',
    you: 'Tell us about your dog once, and how to get in. Add a card.',
    walker: 'Reads the dog profile for each walk they take. Home access details show only for that walk.',
    link: { href: '/what-to-expect#what-we-ask', label: 'What we ask of you' },
  },
  {
    title: 'Book',
    you: 'Choose single walks or a weekly plan. You see the full price first.',
    walker: 'An approved Oakwood walker takes the walk from our board. You see their first name and photo.',
    link: { href: '/pricing', label: 'See prices' },
  },
  {
    title: 'Walk with live updates',
    you: 'Get an alert on arrival and follow the route live.',
    walker: 'Checks in at your door, walks your dog, and sends the halfway photo and a note.',
    link: { href: '/what-to-expect', label: 'What a walk looks like' },
  },
  {
    title: 'Report with photos',
    you: 'Get a photo and a note once your dog is home.',
    walker: 'Locks up when leaving and sends the drop-off photo and a note.',
    link: { href: '/what-to-expect#after', label: 'After the walk' },
  },
]

/** M-03 */
export default async function HowItWorksPage() {
  const session = await getSession().catch(() => null)
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Five steps"
          title="How it works"
          lead="We meet first. After that, you see every walk as it happens."
        />
      </Section>

      <Section label="Steps" className="pt-0 md:pt-0">
        <ol className="flex flex-col gap-md">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <Card className="flex flex-col gap-md">
                <div className="flex items-baseline gap-md">
                  <span className="font-serif text-price">{i + 1}</span>
                  <h2 className="text-heading">{s.title}</h2>
                </div>
                <div className="grid gap-md md:grid-cols-2">
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-label uppercase text-secondary">You</h3>
                    <p className="text-body">{s.you}</p>
                  </div>
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-label uppercase text-secondary">Your walker</h3>
                    <p className="text-body">{s.walker}</p>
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
        <SectionTitle>During the walk</SectionTitle>
        <div className="grid items-center gap-lg md:grid-cols-2">
          <PhotoPlaceholder label="Screen of the live walk tracker: arrived, walking, halfway, heading home" />
          <p className="max-w-prose text-body">
            Arrived, walking, halfway, heading home. Each step is timed, and the map shows the route as it is walked.
          </p>
        </div>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
