import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { PhotoPlaceholder } from '@/components/site/Placeholder'

export const metadata: Metadata = {
  title: 'How it works',
  description: 'From a free meet and greet at your home to a walk you can follow live: how Oakwood Pet Care works, step by step.',
  alternates: { canonical: '/how-it-works' },
}

const STEPS = [
  {
    title: 'Meet and greet',
    you: 'Send one short form. We come to your home, meet your dog, learn the routine, and test how your walker will get in. It costs nothing.',
    walker: 'Nothing yet. A walker sees your dog only after taking one of your walks.',
    link: { href: '/meet', label: 'Book your free meet and greet' },
  },
  {
    title: 'Set up your dog',
    you: 'Tell us about your dog once: health, habits, vet, and how to get in. Add a card. It is saved for every walk after.',
    walker: 'Reads the dog profile for each walk they take. Home access details show only for that walk.',
    link: { href: '/what-to-expect#what-we-ask', label: 'What we ask of you' },
  },
  {
    title: 'Book',
    you: 'Pick one-time walks or a weekly plan. You only see times a walker can take, and the full price before you pay.',
    walker: 'An approved Oakwood walker takes the walk from our board. You see their first name and photo.',
    link: { href: '/pricing', label: 'See prices' },
  },
  {
    title: 'Walk with live updates',
    you: 'Hear the moment your walker arrives, follow the route on a live map, and get a photo at the halfway point.',
    walker: 'Checks in at your door, walks your dog, and sends the halfway photo and a note.',
    link: { href: '/what-to-expect', label: 'What a walk looks like' },
  },
  {
    title: 'Report with photos',
    you: "Get the drop-off photo, the route and your walker's note. Every walk stays in your history.",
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
          eyebrow="How it works"
          title="From hello to home, in five steps"
          lead="You meet us before you book, and after that you see every walk as it happens. Here is exactly what you do, and what your walker does."
        />
      </Section>

      <Section label="Steps" className="pt-0">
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
        <SectionTitle>What you see during a walk</SectionTitle>
        <div className="grid items-center gap-lg md:grid-cols-2">
          <PhotoPlaceholder label="Screen of the live walk tracker: arrived, walking, halfway, heading home" />
          <p className="max-w-prose text-body">
            The walk tracker shows four steps: arrived, walking, halfway, and heading home, with the time each one happened. The map shows the route as it is walked.
          </p>
        </div>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
